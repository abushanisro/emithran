import json
import os
import logging
import tempfile
import hmac
import importlib.metadata
from pathlib import Path
from typing import Dict, Any, List, Optional
from contextlib import asynccontextmanager

from dotenv import load_dotenv
load_dotenv()

from fastapi import FastAPI, File, UploadFile, HTTPException, BackgroundTasks, Request, Security, Form, Depends
from fastapi.responses import FileResponse, JSONResponse
from starlette.background import BackgroundTask
from fastapi.middleware.cors import CORSMiddleware
from fastapi.security.api_key import APIKeyHeader
from slowapi import Limiter, _rate_limit_exceeded_handler
from slowapi.util import get_remote_address
from slowapi.errors import RateLimitExceeded
import uvicorn

from shared.config import AppConfig
from shared.services import StepReader, ShapeMesher, StlWriter, ConversionService
from shared.validators import CONVERTIBLE_EXTENSIONS, FileValidator
from shared.analysis_gate import AnalysisGate
from shared.assembly_report import build_report, export_parts
from shared.exceptions import CADEngineException, FileValidationError, ConversionError, UnknownPartError
from shared import telemetry
from shared.error_reporting import report_failure
from shared import sldprt_converter
from parasolid.convert import PARASOLID_EXTENSIONS, ParasolidRefused, ParasolidUnavailable, convert_to_step, looks_like_parasolid
from mesh.convert import MESH_EXTENSIONS, UNITS as MESH_UNITS, MeshRefused, convert_to_step as convert_mesh_to_step
from mesh.triangles import looks_like_stl

config = AppConfig.from_env()
config.validate()

logging.basicConfig(
    level=getattr(logging, config.log_level),
    format='%(asctime)s - %(name)s - %(levelname)s - %(message)s'
)

if os.getenv("ERROR_LOG_FILE", "true").lower() != "false":
    import logging.handlers
    _error_log_dir = os.getenv("ERROR_LOG_DIR", "logs")
    try:
        os.makedirs(_error_log_dir, exist_ok=True)
        _error_file = logging.handlers.TimedRotatingFileHandler(
            os.path.join(_error_log_dir, "error.log"), when="midnight", backupCount=15, encoding="utf-8",
        )
        _error_file.setLevel(logging.ERROR)
        _error_file.setFormatter(logging.Formatter('%(asctime)s - %(name)s - %(levelname)s - %(message)s'))
        logging.getLogger().addHandler(_error_file)
    except OSError as _e:
        logging.getLogger(__name__).warning(f"error log file disabled: {_e}")
logger = logging.getLogger(__name__)

logger.info(f"Starting CAD Engine in {config.environment} mode")
logger.info(f"Port: {config.port}")
logger.info(f"Max file size: {config.max_file_size_bytes / (1024 * 1024):.2f}MB")
logger.info(f"Rate limit: {config.rate_limit_per_minute} requests/minute")
logger.info(f"CORS origins: {config.cors_origins}")

limiter = Limiter(key_func=get_remote_address)

@asynccontextmanager
async def lifespan(app: FastAPI):
    
    logger.info("Initializing CAD Engine services...")

    os.makedirs(config.temp_dir, exist_ok=True)
    logger.info(f"Temp directory: {config.temp_dir}")

    analysis_gate.start_watchdog()

    step_reader = StepReader()
    shape_mesher = ShapeMesher(
        linear_deflection=config.linear_deflection,
        angular_deflection=config.angular_deflection
    )
    stl_writer = StlWriter(ascii_mode=False)
    
    conversion_service = ConversionService(
        step_reader=step_reader,
        shape_mesher=shape_mesher,
        stl_writer=stl_writer
    )
    
    file_validator = FileValidator(
        max_file_size_bytes=config.max_file_size_bytes
    )
    
    app.state.conversion_service = conversion_service
    app.state.file_validator = file_validator
    app.state.config = config
    
    logger.info("CAD Engine services initialized successfully")
    
    yield
    
    logger.info("Shutting down CAD Engine...")
    telemetry.shutdown()

app = FastAPI(
    title="mithran CAD Engine",
    description="Professional STEP to STL conversion service with security and rate limiting",
    version="2.0.0",
    lifespan=lifespan
)

app.state.limiter = limiter
app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)

_CAD_API_KEY = os.getenv("CAD_ENGINE_API_KEY", "")
_api_key_header = APIKeyHeader(name="X-API-Key", auto_error=False)

async def require_api_key(api_key: str = Security(_api_key_header)):
    if not _CAD_API_KEY:
        raise HTTPException(
            status_code=503,
            detail="Service misconfigured: CAD_ENGINE_API_KEY is not set",
        )
    if not api_key or not hmac.compare_digest(api_key, _CAD_API_KEY):
        raise HTTPException(status_code=403, detail="Invalid or missing API key")

def _internal_error(operation: str, status_code: int = 500) -> HTTPException:
    return HTTPException(status_code=status_code, detail=report_failure(operation, logger))


app.add_middleware(
    CORSMiddleware,
    allow_origins=config.cors_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
    max_age=3600,
)

telemetry.setup(app, service_name="mithran-cad-engine", environment=config.environment)

def cleanup_files(*file_paths):
    for file_path in file_paths:
        try:
            if file_path and os.path.exists(file_path):
                os.unlink(file_path)
                logger.info(f"Cleaned up temp file: {file_path}")
        except Exception as e:
            logger.warning(f"Cleanup error for {file_path}: {str(e)}")


def read_checked_upload(file: UploadFile, file_validator: FileValidator, allowed: Optional[set] = None) -> tuple:
    try:
        if allowed is not None:
            return file_validator.read_upload(file.file, file.filename, allowed)
        return file_validator.read_upload(file.file, file.filename)
    except FileValidationError as e:
        raise HTTPException(status_code=400, detail=str(e))

@app.get("/")
async def root() -> Dict[str, Any]:
    """Root endpoint - service information"""
    return {
        "service": "mithran CAD Engine",
        "status": "running",
        "version": "2.0.0",
        "engine": "OpenCascade Technology (OCCT)",
        "environment": config.environment
    }


analysis_gate = AnalysisGate(config.max_concurrent_analyses, config.queue_wait_seconds, config.analysis_hard_limit_seconds)
analysis_slot = analysis_gate.slot
MAX_ASSEMBLY_FILES = 500


@app.get("/ready")
async def ready() -> JSONResponse:
    """Readiness: can this instance take work? 200, or 503 with reason codes only (the response is unauthenticated).

    /health stays a plain capability report. Backend readiness probes this route, so an instance with no API key
    (which refuses every protected route), or with an unwritable temp directory, is reported before it fails a real upload.
    """
    problems = []
    if not _CAD_API_KEY:
        problems.append("api_key_not_configured")
    if not (os.path.isdir(config.temp_dir) and os.access(config.temp_dir, os.W_OK)):
        problems.append("temp_dir_not_writable")
    return JSONResponse(status_code=503 if problems else 200, content={"ready": not problems, "problems": problems})


def _package_version(package: str) -> str:
    try:
        return importlib.metadata.version(package)
    except importlib.metadata.PackageNotFoundError:
        return "unknown"


@app.get("/health")
async def health() -> Dict[str, Any]:
    return {
        "status": "healthy",
        "opencascade": "pythonocc-core 7.7.2",
        "capabilities": [
            "STEP/IGES to STL Conversion",
            "Parasolid and mesh to STEP conversion",
            "Assembly reading"
        ],
        "limits": {
            "max_file_size_mb": config.max_file_size_bytes / (1024 * 1024),
            "rate_limit_per_minute": config.rate_limit_per_minute,
            "max_memory_mb": 2048,
            "max_concurrent_analyses": analysis_gate.max_concurrent,
            "analysis_hard_limit_seconds": config.analysis_hard_limit_seconds
        },
        "load": {
            "analyses_running": analysis_gate.running(),
            "oldest_analysis_seconds": round(analysis_gate.oldest_seconds(), 1)
        },
        "conversion_settings": {
            "linear_deflection": config.linear_deflection,
            "angular_deflection": config.angular_deflection
        },
        "parasolid": {"extensions": sorted(PARASOLID_EXTENSIONS), "parser": _package_version("parasolid-kit")},
        "mesh": {"extensions": sorted(MESH_EXTENSIONS), "units": sorted(MESH_UNITS)},
    }

@app.post("/convert/step-to-stl")
@limiter.limit(f"{config.rate_limit_per_minute}/minute")
def convert_step_to_stl(
    request: Request,
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
    _auth: None = Security(require_api_key),
    _slot: None = Depends(analysis_slot),
) -> FileResponse:
    """
    Convert a STEP or IGES file to the STL mesh a browser shows, with security validation

    A plain `def` holding an analysis slot, like every heavy OpenCascade route: reading and meshing a model takes seconds
    of CPU and hundreds of megabytes, so it runs in the threadpool (the event loop, and with it /health, stays free) and
    counts against MAX_CONCURRENT_ANALYSES.
    
    Security features:
    - File size validation
    - File type validation (extension + magic number)
    - Rate limiting
    - Automatic cleanup
    
    Args:
        request: FastAPI request (for rate limiting)
        background_tasks: Background task manager
        file: Uploaded STEP/IGES file
        
    Returns:
        STL file (binary format)
        
    Raises:
        HTTPException: On validation or conversion errors
    """
    conversion_service: ConversionService = request.app.state.conversion_service
    file_validator: FileValidator = request.app.state.file_validator
    
    logger.info(f"Received conversion request: {file.filename} from {get_remote_address(request)}")
    
    step_path = None
    stl_path = None
    file_ext, content = read_checked_upload(file, file_validator, CONVERTIBLE_EXTENSIONS)

    try:
        with tempfile.NamedTemporaryFile(delete=False, suffix=file_ext, dir=config.temp_dir, mode="wb") as temp_step:
            step_path = temp_step.name

            temp_step.write(content)  # type: ignore
            temp_step.flush()
        
        try:
            validated_ext, file_size = file_validator.validate_file(step_path, file.filename, CONVERTIBLE_EXTENSIONS)
            logger.info(f"File validated: {file.filename} ({file_size} bytes)")
        except FileValidationError as e:
            cleanup_files(step_path)
            logger.warning(f"File validation failed: {str(e)}")
            raise HTTPException(status_code=400, detail=str(e))
        
        if file_ext == '.sldprt':
            try:
                converted = sldprt_converter.convert(step_path, config.temp_dir)
                cleanup_files(step_path)
                step_path = converted
            except RuntimeError as e:
                cleanup_files(step_path)
                raise HTTPException(status_code=422, detail=str(e))

        stl_path = str(Path(step_path).with_suffix('.stl'))

        try:
            output_path, stl_tri_count = conversion_service.convert(step_path, stl_path)
            logger.info(f"Conversion successful: {file.filename} → STL ({stl_tri_count} triangles)")
        except ConversionError:
            cleanup_files(step_path, stl_path)
            raise _internal_error("Conversion", status_code=422)

        background_tasks.add_task(cleanup_files, step_path, stl_path)

        return FileResponse(
            output_path,
            media_type="application/octet-stream",
            filename=Path(file.filename).stem + ".stl",
            headers={
                "X-Original-Filename": file.filename,
                "X-Conversion-Engine": "OpenCascade",
                "X-File-Size": str(os.path.getsize(output_path)),
                "X-Mesh-Quality": f"linear={config.linear_deflection},angular={config.angular_deflection}",
                "X-STL-Triangle-Count": str(stl_tri_count),
            }
        )
    
    except HTTPException:
        raise
    except Exception as e:
        cleanup_files(step_path, stl_path)
        logger.error(f"Unexpected error: {str(e)}", exc_info=True)
        raise HTTPException(
            status_code=500,
            detail="Internal server error during conversion"
        )


def parasolid_refusal(refused: ParasolidRefused) -> HTTPException:
    return HTTPException(status_code=422, detail={"code": refused.code, "message": refused.message})


@app.post("/convert/parasolid-to-step")
@limiter.limit(f"{config.rate_limit_per_minute}/minute")
def convert_parasolid_to_step(
    request: Request,
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
    _auth: None = Security(require_api_key),
    _slot: None = Depends(analysis_slot),
) -> FileResponse:
    """
    Convert a Parasolid transmit file (.x_t text, .x_b binary) to the STEP file every other route reads.

    The kernel has no Parasolid reader: the file is parsed and each solid body is built from the source's own surfaces, curves
    and topology (parasolid/convert.py). The STEP is returned only when the built solid passes every check there and reads back
    as the same solid; otherwise 422 with the reason and its code, as a part is costed from what its model measures and a wrong
    solid is worse than none. The report of what was built goes in the X-Conversion-Report header (JSON).

    A plain `def` holding an analysis slot, like every heavy OpenCascade route.
    """
    file_validator: FileValidator = request.app.state.file_validator
    file_ext, content = read_checked_upload(file, file_validator, PARASOLID_EXTENSIONS)
    if not looks_like_parasolid(content[:512]):
        raise HTTPException(status_code=400, detail="File content does not match the Parasolid transmit format. Please upload a valid .x_t or .x_b file.")

    logger.info(f"Received Parasolid conversion request: {file.filename} from {get_remote_address(request)}")
    source_path = None
    step_path = None
    try:
        with tempfile.NamedTemporaryFile(delete=False, suffix=file_ext, dir=config.temp_dir, mode="wb") as temp_source:
            source_path = temp_source.name
            temp_source.write(content)
        step_path = str(Path(source_path).with_suffix(".step"))
        stem = Path(file.filename or "part").stem
        try:
            made = convert_to_step(source_path, step_path, stem)
        except ParasolidRefused as refused:
            cleanup_files(source_path, step_path)
            logger.warning(f"Parasolid conversion refused ({refused.code}): {refused.message}")
            raise parasolid_refusal(refused)
        except ParasolidUnavailable:
            cleanup_files(source_path, step_path)
            raise HTTPException(status_code=501, detail={"code": "no_reader", "message": "This build of the CAD engine has no Parasolid reader."})

        logger.info(f"Parasolid conversion successful: {file.filename} → STEP ({made.report.get('faces')} faces, {made.report.get('seconds')} s)")
        background_tasks.add_task(cleanup_files, source_path, step_path)
        return FileResponse(
            step_path,
            media_type="model/step",
            filename=stem + ".step",
            headers={"X-Conversion-Report": json.dumps(made.report, separators=(",", ":"))},
        )
    except HTTPException:
        raise
    except Exception as e:
        cleanup_files(source_path, step_path)
        logger.error(f"Unexpected error in Parasolid conversion: {str(e)}", exc_info=True)
        raise HTTPException(status_code=500, detail="Internal server error during conversion")


def mesh_refusal(refused: MeshRefused) -> HTTPException:
    return HTTPException(status_code=422, detail={"code": refused.code, "message": refused.message})


@app.post("/convert/mesh-to-step")
@limiter.limit(f"{config.rate_limit_per_minute}/minute")
def convert_mesh_to_step_route(
    request: Request,
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
    unit: str = Form("mm"),
    _auth: None = Security(require_api_key),
    _slot: None = Depends(analysis_slot),
) -> FileResponse:
    """
    Convert an STL mesh to the STEP file every other route reads.

    An STL file is triangles only. The faces of the part they were cut from (planes, cylinders, cones, spheres, tori) are found
    again and the solid is built from them (mesh/convert.py), so the part family, the features and the costs that follow are
    worked out from an STL part exactly as from a STEP part. The STEP is returned only when the built solid passes every check
    there and reads back as the same solid; otherwise 422 with the reason and its code (an open mesh, a free-form or scanned
    skin, faces that do not close into a solid). The report of what was built goes in the X-Conversion-Report header (JSON).

    `unit` is what one of the file's numbers is (mm, cm, m, in, ft): an STL file does not say. Millimetres when not given.

    A plain `def` holding an analysis slot, like every heavy OpenCascade route.
    """
    file_validator: FileValidator = request.app.state.file_validator
    file_ext, content = read_checked_upload(file, file_validator, MESH_EXTENSIONS)
    if unit not in MESH_UNITS:
        raise HTTPException(status_code=422, detail={"code": "unknown_unit", "message": f"unit must be one of {', '.join(sorted(MESH_UNITS))}"})
    if not looks_like_stl(content):
        raise HTTPException(status_code=400, detail="File content does not match the STL format. Please upload a valid .stl file.")

    logger.info(f"Received mesh conversion request: {file.filename} from {get_remote_address(request)}")
    source_path = None
    step_path = None
    try:
        with tempfile.NamedTemporaryFile(delete=False, suffix=file_ext, dir=config.temp_dir, mode="wb") as temp_source:
            source_path = temp_source.name
            temp_source.write(content)
        step_path = str(Path(source_path).with_suffix(".step"))
        stem = Path(file.filename or "part").stem
        try:
            made = convert_mesh_to_step(source_path, step_path, stem, unit)
        except MeshRefused as refused:
            cleanup_files(source_path, step_path)
            logger.warning(f"Mesh conversion refused ({refused.code}): {refused.message}")
            raise mesh_refusal(refused)

        logger.info(f"Mesh conversion successful: {file.filename} → STEP ({made.report.get('faces')} faces from {made.report.get('triangles')} triangles, {made.report.get('seconds')} s)")
        background_tasks.add_task(cleanup_files, source_path, step_path)
        return FileResponse(
            step_path,
            media_type="model/step",
            filename=stem + ".step",
            headers={"X-Conversion-Report": json.dumps(made.report, separators=(",", ":"))},
        )
    except HTTPException:
        raise
    except Exception as e:
        cleanup_files(source_path, step_path)
        logger.error(f"Unexpected error in mesh conversion: {str(e)}", exc_info=True)
        raise HTTPException(status_code=500, detail="Internal server error during conversion")


@app.post("/convert/step-to-stl-base64")
@limiter.limit(f"{config.rate_limit_per_minute}/minute")
def convert_step_to_stl_base64(
    request: Request,
    file: UploadFile = File(...),
    _auth: None = Security(require_api_key),
    _slot: None = Depends(analysis_slot),
) -> Dict[str, Any]:
    """
    Convert STEP file to STL and return as base64
    
    Useful for direct embedding in responses or APIs
    
    Args:
        request: FastAPI request (for rate limiting)
        file: Uploaded STEP/IGES file
        
    Returns:
        JSON with base64-encoded STL data
        
    Raises:
        HTTPException: On validation or conversion errors
    """
    import base64
    
    conversion_service: ConversionService = request.app.state.conversion_service
    file_validator: FileValidator = request.app.state.file_validator
    
    logger.info(f"Received base64 conversion request: {file.filename}")
    
    step_path = None
    stl_path = None
    file_ext, content = read_checked_upload(file, file_validator)

    try:
        with tempfile.NamedTemporaryFile(delete=False, suffix=file_ext, dir=config.temp_dir, mode="wb") as temp_step:
            step_path = temp_step.name
            temp_step.write(content)  # type: ignore
            temp_step.flush()
        
        try:
            validated_ext, file_size = file_validator.validate_file(step_path, file.filename)
        except FileValidationError as e:
            cleanup_files(step_path)
            raise HTTPException(status_code=400, detail=str(e))

        if file_ext == '.sldprt':
            try:
                converted = sldprt_converter.convert(step_path, config.temp_dir)
                cleanup_files(step_path)
                step_path = converted
            except RuntimeError as e:
                cleanup_files(step_path)
                raise HTTPException(status_code=422, detail=str(e))

        stl_path = str(Path(step_path).with_suffix('.stl'))

        try:
            output_path, stl_tri_count = conversion_service.convert(step_path, stl_path)
        except ConversionError:
            cleanup_files(step_path, stl_path)
            raise _internal_error("Conversion", status_code=422)

        with open(output_path, 'rb') as f:
            stl_data = f.read()

        stl_base64 = base64.b64encode(stl_data).decode('utf-8')

        return {
            "success": True,
            "original_filename": file.filename,
            "stl_filename": Path(file.filename).stem + ".stl",
            "stl_size": len(stl_data),
            "stl_base64": stl_base64,
            "stl_tri_count": stl_tri_count,
            "mesh_quality": {
                "linear_deflection": config.linear_deflection,
                "angular_deflection": config.angular_deflection
            }
        }
    
    finally:
        cleanup_files(step_path, stl_path)


def _stage_step_uploads(request: Request, files: List[UploadFile], paths: List[str]) -> List[tuple]:
    if len(files) > MAX_ASSEMBLY_FILES:
        raise HTTPException(status_code=400, detail=f"At most {MAX_ASSEMBLY_FILES} files per assembly")
    file_validator: FileValidator = request.app.state.file_validator
    named = []
    for upload in files:
        if Path(upload.filename).suffix.lower() not in (".step", ".stp"):
            raise HTTPException(status_code=400, detail=f"{upload.filename}: only STEP files are supported (export as STEP AP242)")
        _, content = read_checked_upload(upload, file_validator)
        with tempfile.NamedTemporaryFile(delete=False, suffix=".step", dir=config.temp_dir, mode="wb") as tmp:
            paths.append(tmp.name)
            tmp.write(content)
        try:
            file_validator.validate_file(tmp.name, upload.filename)
        except FileValidationError as e:
            raise HTTPException(status_code=400, detail=str(e))
        named.append((upload.filename, tmp.name))
    return named


@app.post("/analyze/assembly")
@limiter.limit(f"{config.rate_limit_per_minute}/minute")
def analyze_assembly(
    request: Request,
    files: List[UploadFile] = File(...),
    _auth: None = Security(require_api_key),
    _slot: None = Depends(analysis_slot),
) -> Dict[str, Any]:
    """
    One product from one or more STEP files: the assembly tree (instances of the same part collapse into a quantity),
    and each distinct part measured once. Contract: contract/assembly.schema.json. A file that cannot be read makes
    the result `partial` instead of failing the call.
    """
    paths: List[str] = []
    try:
        named = _stage_step_uploads(request, files, paths)
        with telemetry.stage("assembly_analysis"):
            return build_report(named)
    finally:
        cleanup_files(*paths)


@app.post("/assembly/parts")
@limiter.limit(f"{config.rate_limit_per_minute}/minute")
def export_assembly_parts(
    request: Request,
    files: List[UploadFile] = File(...),
    parts: str = Form(..., description="JSON array of part ids from /analyze/assembly"),
    _auth: None = Security(require_api_key),
    _slot: None = Depends(analysis_slot),
) -> FileResponse:
    """
    A zip with one STEP file per requested part (`<id with ':' as '_'>.step`), so a part that exists only inside an
    assembly file can be stored and analysed on its own. Send the same files, in the same order, as to /analyze/assembly.
    """
    try:
        wanted = json.loads(parts)
    except ValueError:
        raise HTTPException(status_code=400, detail="parts must be a JSON array of part ids")
    if not isinstance(wanted, list) or not all(isinstance(p, str) for p in wanted) or not wanted:
        raise HTTPException(status_code=400, detail="parts must be a non-empty JSON array of part ids")
    paths: List[str] = []
    fd, zip_path = tempfile.mkstemp(suffix=".zip", dir=config.temp_dir)
    os.close(fd)
    try:
        named = _stage_step_uploads(request, files, paths)
        with telemetry.stage("assembly_analysis"):
            export_parts(named, wanted, zip_path, config.temp_dir)
    except UnknownPartError as e:
        cleanup_files(zip_path)
        raise HTTPException(status_code=400, detail=str(e))
    except BaseException:
        cleanup_files(zip_path)
        raise
    finally:
        cleanup_files(*paths)
    return FileResponse(zip_path, media_type="application/zip", filename="parts.zip", background=BackgroundTask(cleanup_files, zip_path))


@app.exception_handler(CADEngineException)
async def cad_engine_exception_handler(request: Request, exc: CADEngineException):
    """Handle CAD engine specific exceptions"""
    logger.error(f"CAD Engine error: {str(exc)}")
    return JSONResponse(
        status_code=422,
        content={
            "error": "CAD Engine Error",
            "detail": str(exc),
            "type": exc.__class__.__name__
        }
    )

if __name__ == "__main__":
    logger.info(f"Starting CAD Engine on {config.host}:{config.port}")
    
    uvicorn.run(
        "main:app",
        host=config.host,
        port=config.port,
        reload=False,
        log_level=config.log_level.lower(),
        access_log=True
    )
