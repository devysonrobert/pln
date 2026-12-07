import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { SpreadsheetFile, Workbook } from '@oai/artifact-tool';

// Run a temporary copy with CODEX_PRIMARY_RUNTIME_NODE and the primary runtime's
// node_modules symlink. See docs/proposal-import-template.md.
const outputDir = process.argv[2];
if (!outputDir || !path.isAbsolute(outputDir)) {
  throw new Error('Pass an absolute output directory as the first argument.');
}

const fileName = 'modelo_proposta_pln.xlsx';
const headers = [
  'Cliente',
  'Título da proposta',
  'Referência',
  'Cor',
  'Quantidade',
  'Preço unitário',
  'Observação',
];
const colors = {
  graphite: '#242424',
  amber: '#C78B32',
  white: '#FFFFFF',
  body: '#333333',
  muted: '#666666',
  pale: '#F5F5F5',
  rule: '#DFDFDF',
};
const widths = [180, 220, 130, 150, 125, 160, 250];
const workbook = Workbook.create();
const proposal = workbook.worksheets.add('Proposta');
const guide = workbook.worksheets.add('Como preencher');

function baseSheet(sheet, range) {
  sheet.showGridLines = false;
  sheet.getRange(range).format = {
    font: { name: 'Arial', size: 11, color: colors.body },
    fill: colors.white,
    verticalAlignment: 'center',
    horizontalAlignment: 'left',
    rowHeight: 22,
  };
  for (let col = 0; col < widths.length; col += 1) {
    sheet.getRangeByIndexes(0, col, 1, 1).format.columnWidthPx = widths[col];
  }
}

function formatHeader(sheet, row) {
  const range = sheet.getRange(`A${row}:G${row}`);
  range.values = [headers];
  range.format = {
    fill: colors.graphite,
    font: { name: 'Arial', size: 11, bold: true, color: colors.white },
    horizontalAlignment: 'center',
    verticalAlignment: 'center',
    rowHeight: 32,
    wrapText: false,
    borders: {
      insideVertical: { style: 'thin', color: colors.white },
      bottom: { style: 'medium', color: colors.amber },
    },
  };
}

function formatDataRows(sheet, start, end) {
  sheet.getRange(`A${start}:D${end}`).setNumberFormat('@');
  sheet.getRange(`G${start}:G${end}`).setNumberFormat('@');
  sheet.getRange(`E${start}:E${end}`).setNumberFormat('0');
  sheet.getRange(`F${start}:F${end}`).setNumberFormat('0.00');
  sheet.getRange(`E${start}:F${end}`).format.horizontalAlignment = 'right';
  for (let row = start; row <= end; row += 1) {
    const range = sheet.getRange(`A${row}:G${row}`);
    range.format.fill = (row - start) % 2 === 0 ? colors.white : colors.pale;
    range.format.borders = {
      bottom: { style: 'thin', color: colors.rule },
    };
  }
}

baseSheet(proposal, 'A1:G21');
proposal.tabColor = colors.amber;
formatHeader(proposal, 1);
formatDataRows(proposal, 2, 21);
proposal.freezePanes.freezeRows(1);

baseSheet(guide, 'A1:G21');
guide.tabColor = '#A5A5A5';
guide.getRange('A1:G1').format.rowHeight = 9;
guide.getRange('A2').values = [['Como preencher a proposta']];
guide.getRange('A2:G2').format = {
  font: { name: 'Arial', size: 17, bold: true, color: colors.graphite },
  rowHeight: 30,
};
guide.getRange('A3:G3').format = {
  rowHeight: 8,
  borders: { bottom: { style: 'thin', color: colors.amber } },
};
guide.getRange('A4:G4').format.rowHeight = 9;

const instructions = [
  ['Arquivo', 'Preencha a aba Proposta. Use um arquivo por proposta e mantenha os sete cabeçalhos da linha 1.'],
  ['Cliente e título', 'Informe Cliente e Título da proposta na primeira linha preenchida. Se repetir esses campos nas demais linhas, mantenha os mesmos nomes.'],
  ['Referências e fotos', 'Use uma linha por referência e cor. Copie a referência do acervo, preservando zeros à esquerda e os caracteres @ e #. As fotos são incluídas automaticamente.'],
  ['Valores numéricos', 'Quantidade: inteiro a partir de 1. Preço unitário: número a partir de 0, sem símbolo de moeda. Cor, quantidade e preço podem ficar em branco para concluir depois no aplicativo.'],
  ['Valores e fórmulas', 'Digite ou cole valores. Células com fórmulas são rejeitadas na importação. Preserve o formato de texto das referências.'],
  ['Formatos e limites', 'Aceita .xlsx e CSV, até 10.000 linhas e 200 referências distintas. Para incluir mais de 20 linhas, copie uma linha vazia mantendo os formatos.'],
  ['Depois de importar', 'Confira os itens e ajuste taxas, pagamento e datas no aplicativo.'],
];
instructions.forEach(([label, description], index) => {
  const row = index + 5;
  guide.getRange(`A${row}`).values = [[label]];
  guide.getRange(`A${row}`).format = {
    fill: colors.pale,
    font: { name: 'Arial', size: 11, bold: true, color: colors.graphite },
  };
  guide.mergeCells(`B${row}:G${row}`);
  guide.getRange(`B${row}`).values = [[description]];
  guide.getRange(`A${row}:G${row}`).format.rowHeight = 32;
  guide.getRange(`B${row}:G${row}`).format.wrapText = true;
  guide.getRange(`A${row}:G${row}`).format.borders = {
    bottom: { style: 'thin', color: colors.rule },
  };
});

guide.getRange('A12:G12').format.rowHeight = 12;
guide.getRange('A13').values = [['Exemplo ilustrativo']];
guide.getRange('A13:G13').format = {
  font: { name: 'Arial', size: 17, bold: true, color: colors.graphite },
  rowHeight: 30,
};
guide.getRange('A14').values = [['Os dados abaixo são exemplos. A aba Proposta está vazia para receber seus itens.']];
guide.getRange('A14:G14').format = {
  font: { name: 'Arial', size: 11, italic: true, color: colors.muted },
  rowHeight: 23,
};
guide.getRange('A15:G15').format.rowHeight = 8;
formatHeader(guide, 16);
guide.getRange('A17:G19').values = [
  ['CLIENTE EXEMPLO', 'Proposta de exemplo', 'A1018', 'Marsala', 300, 31, null],
  [null, null, 'A1018', 'Preto', 300, 31, null],
  [null, null, 'A1036', 'Marinho', 120, 28, null],
];
formatDataRows(guide, 17, 19);
guide.getRange('A20:G21').format.rowHeight = 9;

workbook.recalculate();

assert.deepEqual(proposal.getRange('A1:G1').values[0], headers);
assert.ok(proposal.getRange('A2:G21').values.every((row) => row.every((value) => value == null || value === '')));
assert.deepEqual(guide.getRange('C17:F19').values, [
  ['A1018', 'Marsala', 300, 31],
  ['A1018', 'Preto', 300, 31],
  ['A1036', 'Marinho', 120, 28],
]);

const inspection = await workbook.inspect({
  kind: 'table',
  range: 'Proposta!A1:G3',
  include: 'values,formulas',
  tableMaxRows: 3,
  tableMaxCols: 7,
  maxChars: 4000,
});
const errors = await workbook.inspect({
  kind: 'match',
  searchTerm: '#REF!|#DIV/0!|#VALUE!|#NAME\\?|#N/A|#NUM!|#NULL!|#SPILL!|#CALC!',
  options: { useRegex: true, maxResults: 20 },
  summary: 'Final formula error scan',
  maxChars: 2000,
});

await fs.mkdir(outputDir, { recursive: true });
for (const [sheetName, range, imageName] of [
  ['Proposta', 'A1:G21', 'proposta-preview.png'],
  ['Como preencher', 'A1:G21', 'como-preencher-preview.png'],
]) {
  const preview = await workbook.render({ sheetName, range, scale: 1.5, format: 'png' });
  await fs.writeFile(path.join(outputDir, imageName), new Uint8Array(await preview.arrayBuffer()));
}
const output = await SpreadsheetFile.exportXlsx(workbook);
await output.save(path.join(outputDir, fileName));
await fs.writeFile(path.join(outputDir, 'template-inspection.json'), JSON.stringify({
  mainSheet: inspection.ndjson,
  errorScan: errors.ndjson,
  header: headers,
  blankInputRows: 20,
  sheets: ['Proposta', 'Como preencher'],
}, null, 2));
console.log(`Created ${path.join(outputDir, fileName)}`);
console.log(inspection.ndjson);
console.log(errors.ndjson);
