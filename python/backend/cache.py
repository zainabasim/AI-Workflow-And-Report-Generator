from __future__ import annotations

from dataclasses import dataclass
from time import time
from typing import Dict, Optional

import pandas as pd


@dataclass
class DatasetState:
    dataset_id: str
    created_at: float
    df: pd.DataFrame
    profile: dict
    chart_data: dict


class DatasetCache:
    def __init__(self, max_items: int = 8, max_age_seconds: int = 60 * 60) -> None:
        self._items: Dict[str, DatasetState] = {}
        self._max_items = max_items
        self._max_age_seconds = max_age_seconds

    def get(self, dataset_id: str) -> Optional[DatasetState]:
        self._evict()
        return self._items.get(dataset_id)

    def put(self, state: DatasetState) -> None:
        self._items[state.dataset_id] = state
        self._evict()

    def _evict(self) -> None:
        now = time()
        expired = [
            k
            for k, v in self._items.items()
            if (now - v.created_at) > self._max_age_seconds
        ]
        for k in expired:
            self._items.pop(k, None)

        if len(self._items) <= self._max_items:
            return

        to_remove = sorted(self._items.values(), key=lambda s: s.created_at)[
            : max(0, len(self._items) - self._max_items)
        ]
        for s in to_remove:
            self._items.pop(s.dataset_id, None)
