import '@testing-library/jest-dom';

// The browser has them and jsdom does not; the drop-down lists need them
Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.releasePointerCapture ??= () => {};
Element.prototype.scrollIntoView ??= () => {};
