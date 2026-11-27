#!/usr/bin/env bash
#----- Build time only: the real Snakefile, on `init`'s config plus a fixture, must find every env built -----#
set -euo pipefail
app=/opt/novum_pipeline
HOME=$(mktemp -d)
export HOME
cd "$HOME"

"$app/docker/entrypoint.sh" init > /dev/null
mkdir -p Data/Raw/RNAs Data/Raw/genomes
cp "$app/docker/build-fixture/query.fa" Data/Raw/RNAs/my_mirnas.fa
cp "$app/docker/build-fixture/target.fna" Data/Raw/genomes/my_genome_cds.fna

listed=$("$app/docker/entrypoint.sh" --list-conda-envs --config 'plots={type: all}' | tail -n +2 | cut -f3)
[ -n "$listed" ] || { echo "check-envs: the Snakefile lists no conda envs" >&2; exit 1; }
while IFS= read -r env; do
    [ -e "$env.env_setup_done" ] || { echo "check-envs: env not built: $env" >&2; exit 1; }
done <<< "$listed"
cd / && rm -rf "$HOME"
