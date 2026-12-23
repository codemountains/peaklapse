"""Use the project venv when available, even without activation."""
from pathlib import Path
import subprocess
import sys

root = Path(__file__).resolve().parents[1]
venv = root / '.venv' / ('Scripts/python.exe' if sys.platform == 'win32' else 'bin/python')
python = str(venv) if venv.is_file() else sys.executable
for script, args in [('mountains.py', ['validate']), ('noise.py', []), ('prepare.py', sys.argv[1:])]:
    result = subprocess.run([python, str(root / 'scripts' / script), *args], cwd=root)
    if result.returncode:
        sys.exit(result.returncode)
