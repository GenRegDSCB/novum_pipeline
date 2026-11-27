#!/usr/bin/env bash
#----- Build time only: every env in one layer, so conda hardlinks the packages they share -----#
set -euo pipefail
envs=/opt/novum_pipeline/Workflow/Envs

conda create -y -q -p /opt/snakemake --file "$envs/environment.linux-64.pin.txt"

#----- One stub rule per env file: the env hash ignores the Snakefile; check-envs.sh confirms -----#
tmp=$(mktemp -d)
cd "$tmp"
targets=()
for f in "$envs"/*.yaml; do
    s=$(basename "$f" .yaml)
    [ "$s" = environment ] && continue
    printf 'rule %s:\n    output: "%s"\n    conda: "%s"\n    shell: "touch {output}"\n' "$s" "$s" "$f"
    targets+=("$s")
done > Snakefile
smk=(snakemake --use-conda "${targets[@]}")
"${smk[@]}" --conda-create-envs-only --cores 1
plots=$(realpath "$("${smk[@]}" --list-conda-envs | awk -F'\t' '$1 ~ /\/plots\.yaml$/ {print $3}')")
cd / && rm -rf "$tmp"

#----- Strip what no rule runs (env hashes ignore it): the plots env's compilers and Python, -----#
#----- then headers, static libs, docs, translations, R help and Python tests everywhere -----#
conda remove -y -q -p "$plots" --force binutils_impl_linux-64 binutils_linux-64 gcc_impl_linux-64 \
    gcc_linux-64 gfortran_impl_linux-64 gxx_impl_linux-64 gxx_linux-64 kernel-headers_linux-64 \
    libgcc-devel_linux-64 libsanitizer libstdcxx-devel_linux-64 make sysroot_linux-64 numpy pip python
for env in /opt/snakemake "$SNAKEMAKE_CONDA_PREFIX"/*_; do
    rm -rf "$env"/include "$env"/man "$env"/share/{doc,man,info,gtk-doc,gir-1.0,locale} \
        "$env"/etc/conda/test-files "$env"/lib/perl5/core_perl/pod \
        "$env"/lib/R/include "$env"/lib/R/library/*/{doc,help,include} \
        "$env"/lib/python3*/{test,idlelib,ensurepip,tkinter,turtledemo}
    find "$env" -path '*/site-packages/*' -type d -name tests -prune -exec rm -rf {} +
    find "$env" -name '*.a' \( -type f -o -type l \) -delete
done
conda clean -afy
rm -rf /root/.cache
