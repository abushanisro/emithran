class CADEngineException(Exception):
    pass


class FileValidationError(CADEngineException):
    pass


class FileSizeExceededError(FileValidationError):
    pass


class InvalidFileTypeError(FileValidationError):
    pass


class StepReadError(CADEngineException):
    pass


class UnknownPartError(CADEngineException):
    pass


class StepWriteError(CADEngineException):
    pass


class MeshingError(CADEngineException):
    pass


class StlWriteError(CADEngineException):
    pass


class ConversionError(CADEngineException):
    pass
