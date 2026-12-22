import os
from dataclasses import dataclass
from typing import List


@dataclass
class AppConfig:
    
    port: int
    host: str
    environment: str
    
    cors_origins: List[str]
    max_file_size_bytes: int
    rate_limit_per_minute: int
    max_board_files: int

    max_concurrent_analyses: int
    queue_wait_seconds: int
    analysis_hard_limit_seconds: int
    fill_simulation_enabled: bool
    
    linear_deflection: float
    angular_deflection: float
    
    face_graph_max_faces: int

    temp_dir: str
    kept_analyses: int
    kept_analysis_days: int

    log_level: str
    
    @classmethod
    def from_env(cls) -> 'AppConfig':
        
        cors_origins_str = os.getenv("CORS_ORIGINS", "http://localhost:3000")
        cors_origins = [origin.strip() for origin in cors_origins_str.split(",")]
        
        max_file_size_mb = int(os.getenv("MAX_FILE_SIZE_MB", os.getenv("MAX_UPLOAD_MB", "50")))
        max_file_size_bytes = max_file_size_mb * 1024 * 1024
        
        linear_deflection = float(os.getenv("LINEAR_DEFLECTION", "0.1"))
        angular_deflection = float(os.getenv("ANGULAR_DEFLECTION", "0.5"))
        
        if not (0.001 <= linear_deflection <= 1.0):
            raise ValueError(f"LINEAR_DEFLECTION must be between 0.001 and 1.0, got {linear_deflection}")
        
        if not (0.1 <= angular_deflection <= 1.0):
            raise ValueError(f"ANGULAR_DEFLECTION must be between 0.1 and 1.0, got {angular_deflection}")
        
        return cls(
            port=int(os.getenv("CAD_ENGINE_PORT", os.getenv("PORT", "5055"))),
            host=os.getenv("HOST", "0.0.0.0"),
            environment=os.getenv("NODE_ENV", "development"),
            cors_origins=cors_origins,
            max_file_size_bytes=max_file_size_bytes,
            rate_limit_per_minute=int(os.getenv("RATE_LIMIT_PER_MINUTE", "10")),
            max_board_files=int(os.getenv("MAX_BOARD_FILES", "40")),
            max_concurrent_analyses=int(os.getenv("MAX_CONCURRENT_ANALYSES", "2")),
            queue_wait_seconds=int(os.getenv("QUEUE_WAIT_SECONDS", "30")),
            analysis_hard_limit_seconds=int(os.getenv("ANALYSIS_HARD_LIMIT_SECONDS", "900")),
            fill_simulation_enabled=os.getenv("FILL_SIMULATION_ENABLED", "true").strip().lower() in ("1", "true", "yes"),
            linear_deflection=linear_deflection,
            angular_deflection=angular_deflection,
            face_graph_max_faces=int(os.getenv("FACE_GRAPH_MAX_FACES", "20000")),
            temp_dir=os.getenv("TEMP_DIR", os.getenv("TMPDIR", "/tmp/cad-files")),
            kept_analyses=int(os.getenv("KEPT_ANALYSES", "300")),
            kept_analysis_days=int(os.getenv("KEPT_ANALYSIS_DAYS", "30")),
            log_level=os.getenv("LOG_LEVEL", "info").upper()
        )
    
    def is_production(self) -> bool:
        return self.environment.lower() == "production"
    
    def validate(self) -> None:
        if self.port < 1 or self.port > 65535:
            raise ValueError(f"Invalid port: {self.port}")
        
        if self.max_file_size_bytes < 1024 * 1024:
            raise ValueError("MAX_FILE_SIZE_MB must be at least 1")
        
        if self.rate_limit_per_minute < 1:
            raise ValueError("RATE_LIMIT_PER_MINUTE must be at least 1")

        if not 1 <= self.max_board_files <= 200:
            raise ValueError(f"MAX_BOARD_FILES must be between 1 and 200, got {self.max_board_files}")
        
        if self.max_concurrent_analyses < 1:
            raise ValueError("MAX_CONCURRENT_ANALYSES must be at least 1")

        if not self.cors_origins:
            raise ValueError("CORS_ORIGINS cannot be empty")
