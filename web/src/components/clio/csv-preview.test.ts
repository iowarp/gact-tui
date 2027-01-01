import { expect, it } from 'vitest';
import { parseCsvPreview } from './csv-preview';

/**
 * Files as archives and instruments write them, and what the service reads in the same bytes
 * (clio-agent `tests/test_gact/test_delimited_tables.py` holds the same cases).
 */
it.each([
  {
    file: "NOAA's monthly CO2: comments with commas in them, then a comma separated table",
    text: [
      '# ----------------------------------',
      '# USE OF NOAA GML DATA',
      '#',
      '# and partner labs (INSTAAR) receive fair credit, for their work, please',
      '#',
      'year,month,decimal date,average,ndays',
      '1958,3,1958.2027,315.71,-1',
      '1958,4,1958.2877,317.45,-1',
      '',
    ].join('\n'),
    comments: 5,
    columns: ['year', 'month', 'decimal date', 'average', 'ndays'],
    first: [1958, 3, 1958.2027, 315.71, -1],
  },
  {
    file: 'semicolons and decimal commas under two kinds of comment and a blank line',
    text: '% Messung 7, Halle 2\r\n// export v1,2\r\n\r\nStation;Zeit;Wert\r\n007;12:00;1,5\r\n012;13:00;2,25\r\n',
    comments: 2,
    columns: ['Station', 'Zeit', 'Wert'],
    first: ['007', '12:00', '1,5'],
  },
  {
    file: 'tabs after a blank first line, with its names in a comment as VCF has them',
    text: '\n##fileformat=VCFv4.2\n#CHROM\tPOS\tINFO\nchr1\t10177\tAC=1,2;AN=4\nchr1\t10352\tAC=3;AN=4\n',
    comments: 1,
    columns: ['CHROM', 'POS', 'INFO'],
    first: ['chr1', 10177, 'AC=1,2;AN=4'],
  },
  {
    file: 'a plain table whose first column is called #',
    text: '#,name,note\n1,Ada,"a, quoted\ncell"\n2,Grace,# not a comment\n',
    comments: 0,
    columns: ['#', 'name', 'note'],
    first: [1, 'Ada', 'a, quoted\ncell'],
  },
])('reads $file', ({ columns, comments, first, text }) => {
  const preview = parseCsvPreview(text);
  expect(preview.columns).toEqual(columns);
  expect(preview.comments).toHaveLength(comments);
  expect(preview.rows).toHaveLength(2);
  expect(columns.map((column) => preview.rows[0]![column])).toEqual(first);
  expect(preview.errors).toEqual([]);
});
