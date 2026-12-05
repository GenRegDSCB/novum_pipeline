import sys
from pathlib import Path

#----- UI/ on sys.path, so tests import the backend modules as the launcher does -----#
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
