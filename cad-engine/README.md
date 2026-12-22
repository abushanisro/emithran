# CAD engine

FastAPI service on OpenCascade (pythonocc-core). It converts CAD files and reads assemblies.

| Route | What it does |
| --- | --- |
| `GET /health`, `GET /ready` | Health and readiness |
| `POST /convert/step-to-stl` | STEP to binary STL |
| `POST /convert/step-to-stl-base64` | STEP to STL as base64 |
| `POST /convert/parasolid-to-step` | Parasolid `.x_t` / `.x_b` to STEP |
| `POST /convert/mesh-to-step` | STL mesh to a STEP solid |
| `POST /analyze/assembly`, `POST /assembly/parts` | Assembly tree and its parts |

A Parasolid file or mesh that cannot be rebuilt as a checked solid is refused with a `422` and the reason.

## Run

```bash
docker compose -f docker-compose.dev.yml up --build
```

The service is on http://localhost:5055 and restarts when a source file changes.

## Test

```bash
docker compose -f docker-compose.dev.yml build cad-engine tests
```

```bash
docker compose -f docker-compose.dev.yml run --rm tests
```
