import { ComponentDocPage } from "@/features/design-system/components/docs/component-doc-page";
import { HeatmapExamples } from "@/features/design-system/examples/heatmap";
import { docMetadata } from "@/features/design-system/lib/registry";

export const metadata = docMetadata("heatmap");

export default function Page() {
  return (
    <ComponentDocPage
      slug="heatmap"
      importCode={`import { Heatmap } from "@/components/charts/heatmap";`}
      examples={<HeatmapExamples />}
      usage={{
        whenToUse: [
          "A measure across two dimensions, such as day of the week by hour: when an audience is active, posting streaks.",
        ],
        do: [
          "Label every row and only a few columns (every 6 hours).",
          <>
            Give <code className="font-mono text-code">columnNames</code> so tooltips read “Tue, 3
            PM”.
          </>,
        ],
        dont: [
          "Don't use it for exact comparisons between cells — the key has five steps; use a Bar List.",
          <>
            Don&rsquo;t pass <code className="font-mono text-code">0</code> for a cell nothing was
            recorded for. Pass <code className="font-mono text-code">null</code>, so a quiet
            measurement and a missing one don&rsquo;t read alike.
          </>,
        ],
      }}
      props={[
        {
          component: "Heatmap",
          rows: [
            { name: "rows", type: "string[]", description: "Row labels top to bottom." },
            {
              name: "columns",
              type: "string[]",
              description: 'Column labels; "" leaves one blank.',
            },
            {
              name: "values",
              type: "(number | null)[][]",
              description: "values[row][column]. null is a cell with nothing recorded, not a zero.",
            },
            {
              name: "columnNames",
              type: "string[]",
              description: "Full column names for the tooltip and table.",
            },
            {
              name: "seriesLabel",
              type: "string",
              default: '"Value"',
              description: "Measure name in the tooltip and table.",
            },
            {
              name: "format",
              type: "(value: number) => string",
              description: "Formats values in the tooltip and table.",
            },
            {
              name: "max",
              type: "number",
              description: "Domain top. Defaults to the largest value.",
            },
            {
              name: "thresholds",
              type: "[number, number, number]",
              description:
                "Cut points for the four shaded steps, from quartileThresholds. Without them the scale is quarters of the maximum, which one exceptional cell flattens.",
            },
            {
              name: "emptyLabel",
              type: "string",
              default: '"No data"',
              description: "What a null cell reads as in the tooltip and the table.",
            },
            {
              name: "cellName",
              type: "(row: number, column: number) => string",
              description:
                "Names one cell for its tooltip. Defaults to its row and column labels; a calendar grid whose columns are weeks needs the day itself.",
            },
          ],
        },
      ]}
      names={[
        "heatmap",
        "heat map",
        "activity grid",
        "best time to post",
        "audience activity",
        "calendar heatmap",
        "contribution grid",
      ]}
    />
  );
}
