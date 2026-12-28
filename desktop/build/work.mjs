import {run} from './targets.mjs';

// The CLI and the native player share their reader and validator.
run(process.env.CARGO||'cargo',['run','--quiet','--release','--locked','--example','work','--',...process.argv.slice(2)]);
