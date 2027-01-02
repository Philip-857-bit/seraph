#!/usr/bin/env python3
"""Compatibility wrapper delegating to run_agentdojo.py with default suite=banking."""

from __future__ import annotations

from run_agentdojo import main

if __name__ == "__main__":
    raise SystemExit(main(default_suites="banking"))
