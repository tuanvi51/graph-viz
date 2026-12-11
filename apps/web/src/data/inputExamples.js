// Small examples for all four combinations of the input toggles.
const EXAMPLE_EDGES = [
  [1, 2, 4],
  [1, 3, 2],
  [2, 4, 3],
  [3, 4, 6],
  [4, 5, 1],
];

export function getInputExample({ directed, weighted }) {
  return {
    directed,
    weighted,
    rawInput: [
      '5 5',
      ...EXAMPLE_EDGES.map(([u, v, weight]) =>
        weighted ? `${u} ${v} ${weight}` : `${u} ${v}`
      ),
    ].join('\n'),
  };
}
