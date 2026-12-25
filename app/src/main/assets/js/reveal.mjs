/** Ask the shell to open whatever hides this control, before scrolling to it or focusing it. */
export const reveal=target=>target?.dispatchEvent(new CustomEvent('sculta-reveal',{bubbles:true}));
