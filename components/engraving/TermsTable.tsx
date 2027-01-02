/** A table of short answers. On a narrow screen each row becomes a small list that repeats the headings. */
export default function TermsTable({ head, rows }: { head: readonly string[]; rows: readonly (readonly string[])[] }) {
  return (
    <table className="eng-terms">
      <thead><tr>{head.map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
      <tbody>
        {rows.map(([name, ...cells]) => (
          <tr key={name}>
            <th scope="row">{name}</th>
            {cells.map((cell, i) => <td key={head[i + 1]}><span aria-hidden="true">{head[i + 1]}</span>{cell}</td>)}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
