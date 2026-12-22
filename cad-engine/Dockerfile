FROM continuumio/miniconda3:26.7.1-1@sha256:eca594d684f495c1a02beff33a9fab53aec8c5830eaf431bb149912dc6c9e4c1 AS parasolid-wheel
WORKDIR /build
COPY requirements.txt ./
RUN if [ "$(uname -m)" != "x86_64" ]; then \
        apt-get update && apt-get install -y --no-install-recommends build-essential && rm -rf /var/lib/apt/lists/* \
        && conda install -y -q -n base -c conda-forge "rust=1.99.1" && conda clean -afy; \
    fi \
    && pip wheel --no-cache-dir --no-deps --wheel-dir /wheels "$(grep -E '^parasolid-kit==' requirements.txt)"

FROM continuumio/miniconda3:26.7.1-1@sha256:eca594d684f495c1a02beff33a9fab53aec8c5830eaf431bb149912dc6c9e4c1

RUN apt-get update && apt-get upgrade -y --no-install-recommends && apt-get install -y --no-install-recommends \
    curl \
    libgomp1 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

RUN conda create -n cad-env python=3.12 -y && \
    conda install -n cad-env -c conda-forge pythonocc-core=7.8.1.1 -y && \
    conda clean -afy

RUN conda update -y -n base -c conda-forge --all && conda clean -afy

SHELL ["conda", "run", "-n", "cad-env", "/bin/bash", "-c"]
COPY requirements.txt ./

COPY --from=parasolid-wheel /wheels /tmp/wheels
RUN conda run -n cad-env pip install --no-cache-dir --find-links /tmp/wheels -r requirements.txt && rm -rf /tmp/wheels

COPY . .

RUN mkdir -p /tmp/cad-files /app/logs

RUN conda remove -y --force -n cad-env pip setuptools wheel; conda remove -y --force -n base pip setuptools wheel; conda clean -afy; true

RUN useradd --system --uid 10002 --create-home --home-dir /home/cad cad && chown -R cad:cad /app /tmp/cad-files /home/cad
USER cad
ENV HOME=/home/cad

EXPOSE 5055

HEALTHCHECK --interval=30s --timeout=10s --start-period=5s --retries=3 \
    CMD curl -f http://localhost:5055/health || exit 1

CMD ["conda", "run", "--no-capture-output", "-n", "cad-env", "python", "main.py"]
