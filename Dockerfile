# syntax=docker/dockerfile:1
#----- Snakemake plus every rule env, pre-built. amd64 only: RNAhybrid and libfaketime have no ARM build -----#
FROM --platform=linux/amd64 condaforge/miniforge3:26.9.4-2@sha256:3a0d9b6b5d8b9059aca9b82ee7660b5f558b71fe764b94dea294549e88287bcf AS base
RUN conda config --system --set channel_priority strict

#----- locks: regenerate the linux-64 pin files with -----#
#----- docker build --platform linux/amd64 --target locks --output type=local,dest=Workflow/Envs . -----#
FROM base AS lock
COPY Workflow/Envs/*.yaml /envs/
RUN mkdir /locks && for f in /envs/*.yaml; do \
        stem=$(basename "$f" .yaml); \
        conda env create -q -f "$f" -p "/tmp/envs/$stem" && \
        conda list --explicit --md5 -p "/tmp/envs/$stem" > "/locks/$stem.linux-64.pin.txt" || exit 1; \
    done && rm -rf /tmp/envs && conda clean -afy

FROM scratch AS locks
COPY --from=lock /locks/ /

#----- envs: every env, from Workflow/Envs alone so code-only changes reuse this layer. -----#
#----- The prefix is part of Snakemake's env hash: keep /opt/conda-envs -----#
FROM base AS envs
ENV PATH=/opt/snakemake/bin:$PATH SNAKEMAKE_CONDA_PREFIX=/opt/conda-envs
COPY Workflow/Envs/ /opt/novum_pipeline/Workflow/Envs/
COPY docker/create-envs.sh /opt/novum_pipeline/docker/
RUN /opt/novum_pipeline/docker/create-envs.sh

#----- Any --user works: HOME is /tmp, and no user site-packages can shadow the envs -----#
ENV HOME=/tmp PYTHONNOUSERSITE=1
WORKDIR /work

#----- code: copied into runtime and test -----#
FROM scratch AS code
COPY Snakefile /opt/novum_pipeline/
COPY Config/config.yaml /opt/novum_pipeline/Config/
COPY Workflow/Scripts/*.py Workflow/Scripts/build_plots.R /opt/novum_pipeline/Workflow/Scripts/
COPY data-prep/*.py /opt/novum_pipeline/data-prep/
COPY docker/ /opt/novum_pipeline/docker/

#----- runtime: what gets published -----#
FROM envs AS runtime
COPY --from=code / /
RUN /opt/novum_pipeline/docker/check-envs.sh
ENTRYPOINT ["/opt/novum_pipeline/docker/entrypoint.sh"]

ARG VERSION=dev
ARG REVISION=unknown
LABEL org.opencontainers.image.title="novum_pipeline" \
      org.opencontainers.image.source="https://github.com/GenRegDSCB/novum_pipeline" \
      org.opencontainers.image.licenses="MIT" \
      org.opencontainers.image.version="${VERSION}" \
      org.opencontainers.image.revision="${REVISION}"

#----- test: pytest goes in before the code, so code-only changes reuse it. Never published. The scripts' -----#
#----- tests run in the postprocess env, found by its pin copy: Snakemake's package holds its own to pandas <3 -----#
FROM envs AS test
RUN conda install -y -p /opt/snakemake pytest=9.2.0 && \
    for pin in "$SNAKEMAKE_CONDA_PREFIX"/*_.pin.txt; do \
        cmp -s "$pin" /opt/novum_pipeline/Workflow/Envs/postprocess.linux-64.pin.txt && ln -s "${pin%.pin.txt}" /opt/postprocess; \
    done; \
    test -L /opt/postprocess && conda install -y -q -p "$(readlink /opt/postprocess)" pytest=9.2.0 && conda clean -afy
COPY --from=code / /
COPY data-prep/tests/ /opt/novum_pipeline/data-prep/tests/
COPY Workflow/Scripts/tests/ /opt/novum_pipeline/Workflow/Scripts/tests/
ENTRYPOINT ["bash", "-c", "PATH=\"$PATH$(printf ':%s' \"$SNAKEMAKE_CONDA_PREFIX\"/*/bin)\"; pytest -p no:cacheprovider /opt/novum_pipeline/data-prep/tests \"$@\"; s=$?; /opt/postprocess/bin/python -m pytest -p no:cacheprovider /opt/novum_pipeline/Workflow/Scripts/tests \"$@\" || s=1; exit $s", "run-tests"]

#----- release: last, so a plain `docker build .` gives the published image -----#
FROM runtime AS release
