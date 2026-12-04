const THEMES = ["system", "light", "dark"];

const themeSource = (value) => (THEMES.includes(value) ? value : "system");

module.exports = { themeSource, THEMES };
