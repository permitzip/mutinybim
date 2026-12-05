// A pin on a review picture, kept in the form only. The server validates and
// associates it with the original checked plan when the person submits.
const form = document.querySelector("[data-review-feedback]");
if (form instanceof HTMLFormElement) {
  const level = form.elements.namedItem("panel");
  const x = form.elements.namedItem("pin_x");
  const y = form.elements.namedItem("pin_y");
  const panels = [...document.querySelectorAll("svg[data-feedback-panel]")];
  if (level instanceof HTMLSelectElement && x instanceof HTMLInputElement && y instanceof HTMLInputElement) {
    const render = () => {
      for (const svg of panels) {
        const pin = svg.querySelector("[data-feedback-pin]");
        const show = svg.dataset.feedbackPanel === level.value && x.value && y.value && x.validity.valid && y.validity.valid;
        pin?.setAttribute("visibility", show ? "visible" : "hidden");
        if (show) pin?.setAttribute("transform", `translate(${x.valueAsNumber} ${y.valueAsNumber})`);
      }
    };
    for (const svg of panels) {
      svg.addEventListener("click", (event) => {
        const matrix = svg.getScreenCTM();
        if (!matrix) return;
        const cursor = svg.createSVGPoint();
        cursor.x = event.clientX;
        cursor.y = event.clientY;
        const point = cursor.matrixTransform(matrix.inverse());
        const px = Math.round(point.x), py = Math.round(point.y);
        if (px < 0 || px > Number(x.max) || py < 0 || py > Number(y.max)) return;
        level.value = svg.dataset.feedbackPanel ?? "";
        x.value = String(px);
        y.value = String(py);
        render();
      });
    }
    form.addEventListener("input", render);
    form.querySelector("[data-clear-pin]")?.addEventListener("click", () => {
      level.value = x.value = y.value = "";
      render();
    });
    render();
  }
}
