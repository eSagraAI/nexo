#!/usr/bin/env node
import { runBridgeCli } from './bridge.js'

const code = await runBridgeCli(process.argv.slice(2))
process.exitCode = code
