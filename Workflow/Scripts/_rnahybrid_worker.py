"""Worker run by GNU Parallel: one RNAhybrid call, written to a file named from the input basenames.
No shell redirection, and the output folder comes from RNAHYBRID_OUT_DIR, so spaces or shell
metacharacters in paths never break the command line."""

import argparse
import os
import subprocess
from pathlib import Path

from _common import which_required, ensure_parent


#----- Deterministic per-job output filename from the chunk (and, when calibrated, query) basename -----#
def out_path_for(out_dir, query_path, chunk_path, calibrated):
    chunk_name = Path(chunk_path).name
    if calibrated:
        name = f"output_{Path(query_path).stem}__{chunk_name}.tsv"
    else:
        name = f"output_{chunk_name}.tsv"
    return Path(out_dir) / name


# The globs rnahybrid.py collects out_path_for's output with, kept beside the naming rule
# they have to match: a divergence otherwise surfaces as "No output files were produced by
# RNAhybrid" from merge_output_files rather than as the naming mismatch it is.
OUTPUT_GLOB_CALIBRATED = "output_*__*.tsv"
OUTPUT_GLOB_BROADCAST  = "output_*.tsv"


#----- Builds the single RNAhybrid command; -d (calibrated) wins over -s (species) -----#
def build_rnahybrid_command(rnahybrid, query, target, max_target_length,
                            species=None, distribution=None, extra_args=()):
    cmd = [rnahybrid, "-q", query, "-t", target, "-c", "-m", str(max_target_length)]
    if distribution is not None:
        cmd += ["-d", distribution]
    elif species is not None:
        cmd += ["-s", species]
    cmd += list(extra_args)
    return cmd


#----- CLI entry point GNU Parallel invokes once per job: parse argv, run the single RNAhybrid call, write its stdout to the derived output file -----#
def main(argv=None):
    parser = argparse.ArgumentParser()
    parser.add_argument("--query", required=True)
    parser.add_argument("--target", required=True)
    parser.add_argument("--max-target-length", required=True)
    parser.add_argument("--species")
    parser.add_argument("--dist")
    parser.add_argument("rnahybrid_args", nargs=argparse.REMAINDER)
    args = parser.parse_args(argv)

    calibrated = args.dist is not None
    out_file = ensure_parent(out_path_for(os.environ["RNAHYBRID_OUT_DIR"], args.query, args.target, calibrated))

    extra = args.rnahybrid_args
    if extra and extra[0] == "--":            # argparse REMAINDER keeps the separator
        extra = extra[1:]

    cmd = build_rnahybrid_command(
        which_required("RNAhybrid", "rnahybrid"),
        args.query, args.target, args.max_target_length,
        species=args.species, distribution=args.dist, extra_args=extra,
    )
    with open(out_file, "w") as fh:
        subprocess.run(cmd, check=True, stdout=fh)


if __name__ == "__main__":
    main()
