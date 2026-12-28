// Virtual-time Rust replay. This checks the clip sequence, rest/wake and
// number of redraws. It is not a CPU or energy measurement.
import {execFileSync} from 'node:child_process';
execFileSync(process.env.CARGO||'cargo',['test','--locked','--test','host','stillness_and_one_pixel_wake'],
  {cwd:new URL('../../desktop/',import.meta.url),stdio:'inherit'});
