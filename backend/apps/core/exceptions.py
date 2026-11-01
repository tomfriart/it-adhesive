from rest_framework import status
from rest_framework.response import Response
from rest_framework.views import exception_handler as drf_exception_handler


def api_exception_handler(exc, context):
    """Normalize DRF errors to {detail} / {field: [errors]} JSON."""
    response = drf_exception_handler(exc, context)
    if response is None and isinstance(exc, (TypeError, ValueError)):
        # Query-string values are frequently passed straight into the ORM;
        # malformed integers/IDs should be a 400, not an unhandled 500.
        return Response({"detail": "Invalid request parameter."}, status=status.HTTP_400_BAD_REQUEST)
    if response is not None and isinstance(response.data, dict) and "detail" not in response.data:
        # field errors — flatten to {"detail": "...", "errors": {...}}
        response.data = {"detail": "Validation failed", "errors": response.data}
    return response
