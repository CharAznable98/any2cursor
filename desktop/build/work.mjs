import {run} from './targets.mjs';

// The CLI and the native editor share their reader, validator and ZIP writer.
run(process.env.CARGO||'cargo',['run','--quiet','--release','--locked','--example','work','--',...process.argv.slice(2)]);
