'use strict';
const { ipcRenderer } = require('electron');

const form = document.getElementById('bypass-form');
const input = document.getElementById('seconds');
const error = document.getElementById('error');

let submitting = false;

form.addEventListener('submit', async function (e) {
    e.preventDefault();
    if (submitting) {
        return;
    }
    submitting = true;
    const result = await ipcRenderer.invoke('bypass-prompt.submit', input.value);
    if (!result.ok) {
        submitting = false;
        error.textContent = result.error;
        input.select();
    }
});

input.addEventListener('input', function () {
    error.textContent = '';
});

document.getElementById('cancel').addEventListener('click', function () {
    ipcRenderer.send('bypass-prompt.cancel');
});

document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') {
        ipcRenderer.send('bypass-prompt.cancel');
    }
});

input.focus();
