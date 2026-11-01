"""Safe allowlisted ordering for list endpoints.

``?ordering=name`` / ``?ordering=-updated`` is validated against a per-view map,
so arbitrary related-field traversal cannot be injected via the query string.
"""

from rest_framework.exceptions import ValidationError


class OrderingMixin:
    # field name -> model field path (str) or a Django expression
    ordering_map: dict[str, object] = {}
    default_ordering: str | None = None

    def apply_ordering(self, queryset):
        raw = (self.request.query_params.get("ordering") or "").strip()
        if not raw:
            if self.default_ordering:
                return queryset.order_by(self.default_ordering, "id")
            return queryset

        descending = raw.startswith("-")
        key = raw[1:] if descending else raw
        expression = self.ordering_map.get(key)
        if expression is None:
            raise ValidationError(
                {"ordering": f"Unsupported ordering field '{key}'. Use one of: {', '.join(sorted(self.ordering_map))}."}
            )

        if isinstance(expression, str):
            ordering = ("-" if descending else "") + expression
        else:
            ordering = expression.desc() if descending else expression.asc()
        # The id tiebreak keeps page boundaries stable when values are equal.
        return queryset.order_by(ordering, "id")
