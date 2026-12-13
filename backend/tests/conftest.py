import os

# The tests need no internet: the "By meaning" chunk view (which may download its model) is off,
# and test_chunking.py checks it with a stand-in embedder.
os.environ.setdefault("SEMANTIC_CHUNKS", "false")
