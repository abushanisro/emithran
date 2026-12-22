import os
from pathlib import Path
from typing import BinaryIO, Set, Tuple

from shared.exceptions import FileSizeExceededError, InvalidFileTypeError


STEP_MAGIC_NUMBERS = [
    b'ISO-10303-21;',
    b'ISO-10303-28;',
]

ALLOWED_EXTENSIONS = {'.step', '.stp', '.sldprt'}

BINARY_NATIVE_EXTENSIONS = {'.sldprt'}

IGES_EXTENSIONS = {'.igs', '.iges'}
CONVERTIBLE_EXTENSIONS = ALLOWED_EXTENSIONS | IGES_EXTENSIONS


def looks_like_iges(header: bytes) -> bool:
    first_line = header.split(b'\n', 1)[0].rstrip(b'\r')
    return len(first_line) >= 73 and first_line[72:73] in (b'S', b'C')


class FileValidator:
    
    def __init__(self, max_file_size_bytes: int):
        self.max_file_size_bytes = max_file_size_bytes

    def read_upload(self, stream: BinaryIO, filename: str | None, allowed: Set[str] = ALLOWED_EXTENSIONS) -> Tuple[str, bytes]:
        file_ext = self.validate_file_extension(filename or '', allowed)
        content = stream.read(self.max_file_size_bytes + 1)
        if len(content) > self.max_file_size_bytes:
            max_mb = self.max_file_size_bytes / (1024 * 1024)
            raise FileSizeExceededError(f"File exceeds maximum allowed size {max_mb:.2f}MB")
        return file_ext, content

    def validate_file_size(self, file_path: str) -> None:
        file_size = os.path.getsize(file_path)
        
        if file_size > self.max_file_size_bytes:
            max_mb = self.max_file_size_bytes / (1024 * 1024)
            actual_mb = file_size / (1024 * 1024)
            raise FileSizeExceededError(
                f"File size {actual_mb:.2f}MB exceeds maximum allowed size {max_mb:.2f}MB"
            )
    
    def validate_file_extension(self, filename: str, allowed: Set[str] = ALLOWED_EXTENSIONS) -> str:
        file_ext = Path(filename).suffix.lower()
        
        if file_ext not in allowed:
            raise InvalidFileTypeError(
                f"Invalid file type: {file_ext}. Supported: {', '.join(sorted(allowed))}"
            )
        
        return file_ext
    
    def validate_magic_number(self, file_path: str, file_ext: str = '') -> None:
        if file_ext in BINARY_NATIVE_EXTENSIONS:
            return

        try:
            with open(file_path, 'rb') as f:
                header = f.read(512)

            if file_ext in IGES_EXTENSIONS:
                if not looks_like_iges(header):
                    raise InvalidFileTypeError(
                        "File content does not match IGES format. "
                        "Please upload a valid IGES file."
                    )
                return

            is_valid = any(
                magic_num in header
                for magic_num in STEP_MAGIC_NUMBERS
            )

            if not is_valid:
                raise InvalidFileTypeError(
                    "File content does not match STEP format. "
                    "Please upload a valid STEP file."
                )

        except IOError as e:
            raise InvalidFileTypeError(f"Cannot read file for validation: {str(e)}")
    
    def validate_file(self, file_path: str, filename: str, allowed: Set[str] = ALLOWED_EXTENSIONS) -> Tuple[str, int]:
        file_ext = self.validate_file_extension(filename, allowed)

        self.validate_file_size(file_path)

        self.validate_magic_number(file_path, file_ext)
        
        file_size = os.path.getsize(file_path)
        return file_ext, file_size
