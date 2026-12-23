"""シームレスな雲用スカラー場。座標軸順は z,y,x、格納は R8。"""
import argparse
import itertools
import json
from pathlib import Path
import numpy as np

DEST = Path(__file__).resolve().parents[1] / "public/assets/noise"
SIZES = {"base": (128,)*3, "detail": (48,)*3, "weather": (512,)*2, "blue": (128,)*2}
VERSION = 1


def coordinates(size, cells, dims):
    axes = np.ogrid[tuple(slice(size) for _ in range(dims))]
    xyz = [(axis.astype("f") + .5) * (cells / size) for axis in axes]
    corner = [p.astype("i") for p in xyz]
    return corner, [p - k.astype("f") for p, k in zip(xyz, corner)]


def perlin(rng, size, cells, dims=3):
    g = rng.standard_normal((cells,)*dims + (dims,), dtype="f")
    g /= np.linalg.norm(g, axis=-1, keepdims=True)
    corner, frac = coordinates(size, cells, dims)
    weight = [t*t*t*(t*(t*6-15)+10) for t in frac]
    out = np.zeros((size,)*dims, dtype="f")
    for d in itertools.product([0, 1], repeat=dims):
        idx = tuple((k+a) % cells for k, a in zip(corner, d))
        value, w = 0, 1
        for i, a in enumerate(d):
            value += g[..., i][idx] * (frac[i]-a)
            w = w * (weight[i] if a else 1-weight[i])
        out += w * value
    return out


def worley(rng, size, cells):
    g = rng.uniform(.06, .94, (cells, cells, cells, 3)).astype("f")
    corner, frac = coordinates(size, cells, 3)
    nearest = np.full((size,)*3, np.inf, dtype="f")
    for d in itertools.product([-1, 0, 1], repeat=3):
        idx = tuple((k+a) % cells for k, a in zip(corner, d))
        dsq = sum((g[..., i][idx] + a - frac[i])**2 for i, a in enumerate(d))
        np.minimum(dsq, nearest, out=nearest)
    return 1 - np.sqrt(nearest)


def normalize(a):
    return np.clip(.5 + (a - a.mean()) * (.177 / a.std()), 0, 1)


def generate(name, seed):
    n = SIZES[name][0]
    rng = np.random.default_rng(seed)
    if name == "blue":
        # Shape the spectrum and restore a uniform distribution with rank ordering.
        f = np.fft.fftfreq(n)
        mask = np.minimum(1, np.hypot(f[:, None], f[None, :]) * 2.1)**2
        field = rng.normal(size=(n, n))
        for _ in range(5):
            values = np.fft.ifft2(np.fft.fft2(field)*mask).real
            field = values.ravel().argsort().argsort().reshape(n, n) / (n*n)
        return field
    if name == "weather":
        return normalize(sum(perlin(rng, n, k, 2)*.59**i for i, k in enumerate((5, 12, 21, 41, 83, 167))))
    cells = (7, 14, 28) if name == "base" else (4, 9, 18)
    billows = sum(worley(rng, n, k)*.55**i for i, k in enumerate(cells))
    if name == "detail":
        return normalize(billows)
    masses = sum(perlin(rng, n, k)*.57**i for i, k in enumerate((4, 8, 16, 32, 64)))
    # Inverted cellular distances carve the Perlin field into rounded structures.
    return normalize(.58*normalize(masses) + .42*normalize(billows))


if __name__ == "__main__":
    cli = argparse.ArgumentParser()
    cli.add_argument("--seed", type=int, default=3180)
    seed = cli.parse_args().seed
    DEST.mkdir(exist_ok=True, parents=True)
    stamp = DEST / "seed.json"
    meta = {"version": VERSION, "seed": seed}
    reuse = stamp.exists() and json.loads(stamp.read_text()) == meta
    for i, (name, shape) in enumerate(SIZES.items()):
        path = DEST / (name + ".bin")
        if reuse and path.exists() and path.stat().st_size == np.prod(shape):
            continue
        print("Generating", name, shape, flush=True)
        field = generate(name, seed+i)
        np.rint(field * 255).astype("u1").tofile(path)
    stamp.write_text(json.dumps(meta) + "\n")
