// Above this many comparisons a changed stretch is shown as taken out and put in as a whole.
const MOST_COMPARISONS = 4_000_000;

// What was taken out and put in, line by line: [["same" | "out" | "in", line]].
export function compare(before, after) {
  const [a, b] = [before, after].map((text) => (text ? text.replace(/\n$/, "").split("\n") : []));
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a.at(-1 - end) === b.at(-1 - end)) end++;
  const [out, put] = [a.slice(start, a.length - end), b.slice(start, b.length - end)];
  const same = (lines) => lines.map((line) => ["same", line]);
  const middle = out.length * put.length > MOST_COMPARISONS ? [...out.map((line) => ["out", line]), ...put.map((line) => ["in", line])] : longest(out, put);
  return [...same(a.slice(0, start)), ...middle, ...same(a.slice(a.length - end))];
}

function longest(a, b) {
  const width = b.length + 1;
  const common = new Uint32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--) common[i * width + j] = a[i] === b[j] ? common[(i + 1) * width + j + 1] + 1 : Math.max(common[(i + 1) * width + j], common[i * width + j + 1]);
  const lines = [];
  for (let i = 0, j = 0; i < a.length || j < b.length;) {
    if (i < a.length && j < b.length && a[i] === b[j]) lines.push(["same", a[i++]]) && j++;
    else if (j === b.length || (i < a.length && common[(i + 1) * width + j] >= common[i * width + j + 1])) lines.push(["out", a[i++]]);
    else lines.push(["in", b[j++]]);
  }
  return lines;
}
