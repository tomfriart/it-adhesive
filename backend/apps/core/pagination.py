"""Opt-in pagination.

The frontend historically rendered full lists, so enabling a global page size
would silently truncate them. This pagination class only paginates when the
caller passes ``limit`` or ``offset``; otherwise the response stays a plain
array.
"""

from rest_framework.pagination import LimitOffsetPagination


class OptionalLimitOffsetPagination(LimitOffsetPagination):
    default_limit = 100
    max_limit = 500

    def paginate_queryset(self, queryset, request, view=None):
        if "limit" not in request.query_params and "offset" not in request.query_params:
            return None
        return super().paginate_queryset(queryset, request, view=view)
