// Runs in the same terminal after the wizard: a whole typed line must arrive, and be echoed.
process.stdout.write('READY> ');
process.stdin.once('data', (d) => { console.log(`\nGOT[${String(d).trim()}]`); process.exit(0); });
