lumen.onCommand('date', () => lumen.insert('date'));

lumen.onCommand('count', async () => {
  const last = await lumen.lastCommand();
  if (!last) return lumen.notify('Run a command first.');
  const lines = last.output.split('\n').filter((line) => line !== '').length;
  return lumen.notify(`${last.command} printed ${lines} ${lines === 1 ? 'line' : 'lines'}.`);
});
