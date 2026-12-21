#!/usr/bin/env bash
set -e
cd "$(dirname "$0")"
g++ -std=c++17 -O2 -Wall -Wextra backend/main.cpp -o backend/skyshield
echo "C++ engine compiled successfully."
