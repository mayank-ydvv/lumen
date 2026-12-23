const show = (id, text) => {
  document.getElementById(id).textContent = text;
};

document.getElementById('refresh').addEventListener('click', async () => {
  try {
    const last = await lumen.lastCommand();
    show('command', last ? last.command : 'Nothing yet.');
    show('result', last ? `${last.output.length} characters, exit code ${last.exit}` : '');
  } catch (err) {
    show('result', err.message);
  }
});
