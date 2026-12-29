import {run} from './targets.mjs';

// The CLI and the native player share their reader and validator.
const args=process.argv.slice(2), replay=args[0]==='replay';
if(replay)args[0]='--json';
run(process.env.CARGO||'cargo',['run','--quiet','--release','--locked','--example',replay?'replay':'work','--',...args]);
