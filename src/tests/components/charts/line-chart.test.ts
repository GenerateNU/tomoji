import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { Chart } from "@/components/charts/line-chart";

it("renders missing history as gaps and accessible unavailable values", () => {
  const html = renderToStaticMarkup(
    createElement(Chart, {
      values: [10, 20, null, 40],
      xValues: [100, 110, 180, 200],
      pointLabels: ["Day 1", "Day 2", "Day 9", "Day 11"],
    }),
  );
  expect(html).toContain("Not available");
  expect(html).not.toMatch(/NaN|Infinity/);
  expect(html.match(/class="stroke-blue-primary"/g)).toHaveLength(1);
  expect(html).toContain("left:100%");
});

it("renders an entirely unavailable history without numerical artifacts", () => {
  const html = renderToStaticMarkup(createElement(Chart, { values: [null, null] }));
  expect(html).not.toMatch(/NaN|Infinity/);
  expect(html).not.toContain("<path");
});
