#!/bin/bash
# usage: runall.sh outdir [tests|checks|all]
cd "$(dirname "$0")/.."
OUT=$1; MODE=${2:-all}; HTML=$3; mkdir -p $OUT
if [ "$MODE" != checks ]; then
for f in tests/*.test.mjs; do n=$(basename $f .test.mjs); [ "$n" = validation ] && continue; timeout 600 node $f > $OUT/t_$n.txt 2>&1; echo "$n exit=$? $(grep -c '^FAIL' $OUT/t_$n.txt) fails" >> $OUT/summary.txt; done
fi
if [ "$MODE" != tests ]; then
for f in tools/*_check.mjs; do n=$(basename $f .mjs); timeout 900 node $f $HTML > $OUT/c_$n.txt 2>&1; echo "$n exit=$? $(grep -c '^FAIL' $OUT/c_$n.txt) fails $(grep -c '^PASS' $OUT/c_$n.txt) pass" >> $OUT/summary.txt; done
fi
echo DONE >> $OUT/summary.txt
