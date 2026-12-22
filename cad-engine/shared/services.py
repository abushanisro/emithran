import os
import logging
from typing import Optional

from OCC.Core.STEPControl import STEPControl_Reader
from OCC.Core.IGESControl import IGESControl_Reader
from OCC.Core.IFSelect import IFSelect_RetDone
from OCC.Core.BRepMesh import BRepMesh_IncrementalMesh
from OCC.Core.StlAPI import StlAPI_Writer
from OCC.Core.TopoDS import TopoDS_Shape

from shared.exceptions import StepReadError, MeshingError, StlWriteError, ConversionError


logger = logging.getLogger(__name__)


class StepReader:
    
    def read(self, step_file_path: str) -> TopoDS_Shape:
        try:
            logger.info(f"Reading STEP file: {step_file_path}")
            
            if not os.path.exists(step_file_path):
                raise StepReadError(f"STEP file does not exist: {step_file_path}")
            
            file_size = os.path.getsize(step_file_path)
            logger.info(f"STEP file size: {file_size} bytes")
            
            reader = STEPControl_Reader()
            
            status = reader.ReadFile(step_file_path)
            logger.info(f"STEP read status: {status}")
            
            if status != IFSelect_RetDone:
                raise StepReadError(f"Failed to read STEP file, status code: {status}")
            
            logger.info("Transferring roots...")
            nb_roots = reader.TransferRoots()
            logger.info(f"Transferred {nb_roots} roots")
            
            shape = reader.OneShape()
            
            if shape is None or shape.IsNull():
                raise StepReadError("STEP file contains no solid geometry")
            
            logger.info(f"Successfully read STEP file - Shape type: {shape.ShapeType()}")
            return shape
        
        except StepReadError:
            raise
        except Exception as e:
            logger.error(f"Unexpected error reading STEP file: {str(e)}", exc_info=True)
            raise StepReadError(f"Error reading STEP file: {str(e)}")


class IgesReader:

    def read(self, iges_file_path: str) -> TopoDS_Shape:
        try:
            logger.info(f"Reading IGES file: {iges_file_path}")
            if not os.path.exists(iges_file_path):
                raise StepReadError(f"IGES file does not exist: {iges_file_path}")

            reader = IGESControl_Reader()
            status = reader.ReadFile(iges_file_path)
            if status != IFSelect_RetDone:
                raise StepReadError(f"Failed to read IGES file, status code: {status}")

            reader.TransferRoots()
            shape = reader.OneShape()
            if shape.IsNull():
                raise StepReadError("IGES file contains no valid shapes")

            logger.info(f"Successfully read IGES file - Shape type: {shape.ShapeType()}")
            return shape

        except StepReadError:
            raise
        except Exception as e:
            logger.error(f"Unexpected error reading IGES file: {str(e)}", exc_info=True)
            raise StepReadError(f"Error reading IGES file: {str(e)}")


class ShapeMesher:
    
    def __init__(self, linear_deflection: float, angular_deflection: float):
        self.linear_deflection = linear_deflection
        self.angular_deflection = angular_deflection
        logger.info(
            f"ShapeMesher initialized (linear: {linear_deflection}, "
            f"angular: {angular_deflection})"
        )
    
    def mesh(self, shape: TopoDS_Shape) -> TopoDS_Shape:
        try:
            logger.info("Meshing shape...")
            
            mesh = BRepMesh_IncrementalMesh(
                shape,
                self.linear_deflection,
                False,
                self.angular_deflection,
                True
            )
            
            mesh.Perform()
            
            if not mesh.IsDone():
                raise MeshingError("Meshing operation failed")
            
            logger.info("Meshing completed successfully")
            return shape
        
        except MeshingError:
            raise
        except Exception as e:
            logger.error(f"Unexpected error during meshing: {str(e)}", exc_info=True)
            raise MeshingError(f"Error meshing shape: {str(e)}")


class StlWriter:
    
    def __init__(self, ascii_mode: bool = False):
        self.ascii_mode = ascii_mode
        logger.info(f"StlWriter initialized (ASCII mode: {ascii_mode})")
    
    def write(self, shape: TopoDS_Shape, stl_file_path: str):
        import struct as _struct

        try:
            logger.info(f"Writing STL file: {stl_file_path}")

            stl_writer = StlAPI_Writer()
            stl_writer.SetASCIIMode(self.ascii_mode)

            stl_writer.Write(shape, stl_file_path)

            if not os.path.exists(stl_file_path):
                raise StlWriteError("STL file was not created")

            file_size = os.path.getsize(stl_file_path)

            stl_tri_count: int = 0
            try:
                with open(stl_file_path, 'rb') as _f:
                    _f.seek(80)
                    stl_tri_count = _struct.unpack('<I', _f.read(4))[0]
                logger.info(
                    f"STL written: {file_size} bytes, {stl_tri_count} triangles "
                    f"[compare with face_map_tri_total from /analyze/geometry to verify ordering]"
                )
            except Exception as _e:
                logger.warning(f"Could not read STL header triangle count: {_e}")

            return stl_file_path, stl_tri_count

        except StlWriteError:
            raise
        except Exception as e:
            logger.error(f"Unexpected error writing STL file: {str(e)}", exc_info=True)
            raise StlWriteError(f"Error writing STL file: {str(e)}")


class ConversionService:
    
    def __init__(
        self,
        step_reader: StepReader,
        shape_mesher: ShapeMesher,
        stl_writer: StlWriter,
        iges_reader: Optional[IgesReader] = None
    ):
        self.iges_reader = iges_reader or IgesReader()
        self.step_reader = step_reader
        self.shape_mesher = shape_mesher
        self.stl_writer = stl_writer
        logger.info("ConversionService initialized")
    
    def convert(self, step_file_path: str, stl_file_path: str):
        logger.info(f"Starting conversion: {step_file_path} → {stl_file_path}")
        
        try:
            is_iges = step_file_path.lower().endswith(('.igs', '.iges'))
            shape = (self.iges_reader if is_iges else self.step_reader).read(step_file_path)
            
            meshed_shape = self.shape_mesher.mesh(shape)
            
            output_path, stl_tri_count = self.stl_writer.write(meshed_shape, stl_file_path)

            logger.info(f"Conversion completed successfully (STL triangles: {stl_tri_count})")
            return output_path, stl_tri_count
        
        except (StepReadError, MeshingError, StlWriteError) as e:
            logger.error(f"Conversion failed: {str(e)}")
            raise ConversionError(f"Conversion failed: {str(e)}")
        except Exception as e:
            logger.error(f"Unexpected conversion error: {str(e)}", exc_info=True)
            raise ConversionError(f"Unexpected error during conversion: {str(e)}")
