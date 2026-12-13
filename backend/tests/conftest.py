import os

# The tests need no internet: the "By meaning" chunk view (which may download its model) is off,
# and test_chunking.py checks it with a stand-in embedder.
os.environ.setdefault("SEMANTIC_CHUNKS", "false")

import tempfile  # noqa: E402

# Past checks go to a throwaway database, never the real one in ./data.
os.environ.setdefault("DATABASE_PATH", os.path.join(tempfile.mkdtemp(prefix="aibv-test-"), "app.db"))
