import logging
import uuid


def report_failure(operation: str, logger: logging.Logger) -> str:
    error_id = uuid.uuid4().hex
    logger.error("%s failed (error %s)", operation, error_id, exc_info=True)
    return f"{operation} failed (error {error_id})."
