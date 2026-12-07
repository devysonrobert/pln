import type { ColorRecord } from "./color-types";

/** Verified visible PDF occurrences. No fabric associations are inferred. */
export const COLOR_SOURCES = [
  {
    "key": "alto-verao-2027",
    "name": "CORES ALTO VERÃO 27.pdf",
    "collection": "Alto Verão 2027",
    "count": 17
  },
  {
    "key": "inverno-2027",
    "name": "CARTELA DE CORES INVERNO 2027.pdf",
    "collection": "Inverno 2027",
    "count": 12
  },
  {
    "key": "inverno-2026",
    "name": "CARTELA DE CORES INVERNO 2026.pdf",
    "collection": "Inverno 2026",
    "count": 17
  }
] as const;

export const COLOR_SEED: (Omit<ColorRecord, "id" | "revision" | "archived" | "createdAt" | "updatedAt"> & {sourceKey:string})[] = [
  {
    "sourceKey": "alto-verao-2027:1",
    "name": "PRETO",
    "internalCode": "",
    "pantone": "",
    "hex": "#000000",
    "collection": "Alto Verão 2027",
    "aliases": [],
    "notes": "",
    "origin": "Preenchimento vetorial do PDF fornecido pela PLN; simulação digital.",
    "source": {
      "key": "alto-verao-2027",
      "file": "CORES ALTO VERÃO 27.pdf",
      "page": 1,
      "position": 1,
      "originalName": "PRETO",
      "originalPantone": ""
    },
    "issues": [
      "Pantone não informado na fonte."
    ]
  },
  {
    "sourceKey": "alto-verao-2027:2",
    "name": "CHUMBO",
    "internalCode": "",
    "pantone": "19-3906 TPG",
    "hex": "#4A4B4D",
    "collection": "Alto Verão 2027",
    "aliases": [],
    "notes": "",
    "origin": "Preenchimento vetorial do PDF fornecido pela PLN; simulação digital.",
    "source": {
      "key": "alto-verao-2027",
      "file": "CORES ALTO VERÃO 27.pdf",
      "page": 1,
      "position": 2,
      "originalName": "CHUMBO",
      "originalPantone": "19-3906 TPG"
    },
    "issues": []
  },
  {
    "sourceKey": "alto-verao-2027:3",
    "name": "CINZA",
    "internalCode": "",
    "pantone": "14-4107 TPG",
    "hex": "#BABCBD",
    "collection": "Alto Verão 2027",
    "aliases": [],
    "notes": "",
    "origin": "Preenchimento vetorial do PDF fornecido pela PLN; simulação digital.",
    "source": {
      "key": "alto-verao-2027",
      "file": "CORES ALTO VERÃO 27.pdf",
      "page": 1,
      "position": 3,
      "originalName": "CINZA",
      "originalPantone": "14-4107 TPG"
    },
    "issues": []
  },
  {
    "sourceKey": "alto-verao-2027:4",
    "name": "BRANCO",
    "internalCode": "",
    "pantone": "11-4001 TPG",
    "hex": "#FFFFFF",
    "collection": "Alto Verão 2027",
    "aliases": [],
    "notes": "",
    "origin": "Preenchimento vetorial do PDF fornecido pela PLN; simulação digital.",
    "source": {
      "key": "alto-verao-2027",
      "file": "CORES ALTO VERÃO 27.pdf",
      "page": 1,
      "position": 4,
      "originalName": "BRANCO",
      "originalPantone": "11-4001 TPG"
    },
    "issues": []
  },
  {
    "sourceKey": "alto-verao-2027:5",
    "name": "STERLING BLUE",
    "internalCode": "",
    "pantone": "15-4309 TPG",
    "hex": "#97B4BB",
    "collection": "Alto Verão 2027",
    "aliases": [],
    "notes": "",
    "origin": "Preenchimento vetorial do PDF fornecido pela PLN; simulação digital.",
    "source": {
      "key": "alto-verao-2027",
      "file": "CORES ALTO VERÃO 27.pdf",
      "page": 1,
      "position": 5,
      "originalName": "STERLING BLUE",
      "originalPantone": "15-4309 TPG"
    },
    "issues": []
  },
  {
    "sourceKey": "alto-verao-2027:6",
    "name": "MARINHO",
    "internalCode": "",
    "pantone": "19-3927 TPG",
    "hex": "#0D2B43",
    "collection": "Alto Verão 2027",
    "aliases": [],
    "notes": "",
    "origin": "Preenchimento vetorial do PDF fornecido pela PLN; simulação digital.",
    "source": {
      "key": "alto-verao-2027",
      "file": "CORES ALTO VERÃO 27.pdf",
      "page": 1,
      "position": 6,
      "originalName": "MARINHO",
      "originalPantone": "19-3927 TPG"
    },
    "issues": [
      "O Pantone de MARINHO muda entre as coleções de 2026 e 2027."
    ]
  },
  {
    "sourceKey": "alto-verao-2027:7",
    "name": "VERMELHO SAVAGE",
    "internalCode": "",
    "pantone": "19-1934 TCX",
    "hex": "#9D202F",
    "collection": "Alto Verão 2027",
    "aliases": [],
    "notes": "",
    "origin": "Preenchimento vetorial do PDF fornecido pela PLN; simulação digital.",
    "source": {
      "key": "alto-verao-2027",
      "file": "CORES ALTO VERÃO 27.pdf",
      "page": 1,
      "position": 7,
      "originalName": "VERMELHO SAVAGE",
      "originalPantone": "19-1934 TCX"
    },
    "issues": []
  },
  {
    "sourceKey": "alto-verao-2027:8",
    "name": "MARSALA",
    "internalCode": "",
    "pantone": "19-1534 TPG",
    "hex": "#54252D",
    "collection": "Alto Verão 2027",
    "aliases": [],
    "notes": "",
    "origin": "Preenchimento vetorial do PDF fornecido pela PLN; simulação digital.",
    "source": {
      "key": "alto-verao-2027",
      "file": "CORES ALTO VERÃO 27.pdf",
      "page": 1,
      "position": 8,
      "originalName": "MARSALA",
      "originalPantone": "19-1534 TPG"
    },
    "issues": []
  },
  {
    "sourceKey": "alto-verao-2027:9",
    "name": "CAQUI PEDREIRA",
    "internalCode": "",
    "pantone": "19-0414 TPG",
    "hex": "#B8A997",
    "collection": "Alto Verão 2027",
    "aliases": [],
    "notes": "",
    "origin": "Preenchimento vetorial do PDF fornecido pela PLN; simulação digital.",
    "source": {
      "key": "alto-verao-2027",
      "file": "CORES ALTO VERÃO 27.pdf",
      "page": 1,
      "position": 9,
      "originalName": "CAQUI PEDREIRA",
      "originalPantone": "19-0414 TPG"
    },
    "issues": [
      "O nome possui códigos diferentes nas cartelas de 2027. Conferir a origem antes de associar.",
      "Este Pantone aparece com nomes diferentes entre as cartelas de 2027."
    ]
  },
  {
    "sourceKey": "alto-verao-2027:10",
    "name": "MARROM ACORN",
    "internalCode": "",
    "pantone": "18-1314 TPG",
    "hex": "#7F665C",
    "collection": "Alto Verão 2027",
    "aliases": [],
    "notes": "",
    "origin": "Preenchimento vetorial do PDF fornecido pela PLN; simulação digital.",
    "source": {
      "key": "alto-verao-2027",
      "file": "CORES ALTO VERÃO 27.pdf",
      "page": 1,
      "position": 10,
      "originalName": "MARROM ACORN",
      "originalPantone": "18-1314TPG"
    },
    "issues": []
  },
  {
    "sourceKey": "alto-verao-2027:11",
    "name": "AMARELO VAUXHAL",
    "internalCode": "",
    "pantone": "12-0715 TPG",
    "hex": "#F3E0AB",
    "collection": "Alto Verão 2027",
    "aliases": [],
    "notes": "",
    "origin": "Preenchimento vetorial do PDF fornecido pela PLN; simulação digital.",
    "source": {
      "key": "alto-verao-2027",
      "file": "CORES ALTO VERÃO 27.pdf",
      "page": 1,
      "position": 11,
      "originalName": "AMARELO VAUXHAL",
      "originalPantone": "12-0715 TPG"
    },
    "issues": []
  },
  {
    "sourceKey": "alto-verao-2027:12",
    "name": "ARENA",
    "internalCode": "",
    "pantone": "14-1116 TPG",
    "hex": "#D2C8AD",
    "collection": "Alto Verão 2027",
    "aliases": [],
    "notes": "",
    "origin": "Preenchimento vetorial do PDF fornecido pela PLN; simulação digital.",
    "source": {
      "key": "alto-verao-2027",
      "file": "CORES ALTO VERÃO 27.pdf",
      "page": 1,
      "position": 12,
      "originalName": "ARENA",
      "originalPantone": "14-1116 TPG"
    },
    "issues": []
  },
  {
    "sourceKey": "alto-verao-2027:13",
    "name": "CREME",
    "internalCode": "",
    "pantone": "12-0602 TPG",
    "hex": "#F4F5F0",
    "collection": "Alto Verão 2027",
    "aliases": [],
    "notes": "",
    "origin": "Preenchimento vetorial do PDF fornecido pela PLN; simulação digital.",
    "source": {
      "key": "alto-verao-2027",
      "file": "CORES ALTO VERÃO 27.pdf",
      "page": 1,
      "position": 13,
      "originalName": "CREME",
      "originalPantone": "12-0602 TPG"
    },
    "issues": []
  },
  {
    "sourceKey": "alto-verao-2027:14",
    "name": "VERDE NAVAS",
    "internalCode": "",
    "pantone": "19-4726 TPG",
    "hex": "#32575D",
    "collection": "Alto Verão 2027",
    "aliases": [],
    "notes": "",
    "origin": "Preenchimento vetorial do PDF fornecido pela PLN; simulação digital.",
    "source": {
      "key": "alto-verao-2027",
      "file": "CORES ALTO VERÃO 27.pdf",
      "page": 1,
      "position": 14,
      "originalName": "VERDE NAVAS",
      "originalPantone": "19-4726 TPG"
    },
    "issues": []
  },
  {
    "sourceKey": "alto-verao-2027:15",
    "name": "CARAFE",
    "internalCode": "",
    "pantone": "19-1116 TPG",
    "hex": "#5D473A",
    "collection": "Alto Verão 2027",
    "aliases": [],
    "notes": "",
    "origin": "Preenchimento vetorial do PDF fornecido pela PLN; simulação digital.",
    "source": {
      "key": "alto-verao-2027",
      "file": "CORES ALTO VERÃO 27.pdf",
      "page": 1,
      "position": 15,
      "originalName": "CARAFE",
      "originalPantone": "19-1116 TPG"
    },
    "issues": []
  },
  {
    "sourceKey": "alto-verao-2027:16",
    "name": "DENIM",
    "internalCode": "",
    "pantone": "18-4027 TPG",
    "hex": "#586F8B",
    "collection": "Alto Verão 2027",
    "aliases": [],
    "notes": "",
    "origin": "Preenchimento vetorial do PDF fornecido pela PLN; simulação digital.",
    "source": {
      "key": "alto-verao-2027",
      "file": "CORES ALTO VERÃO 27.pdf",
      "page": 1,
      "position": 16,
      "originalName": "DENIM",
      "originalPantone": "18-4027 TPG"
    },
    "issues": []
  },
  {
    "sourceKey": "alto-verao-2027:17",
    "name": "ICEBERG GREEN",
    "internalCode": "",
    "pantone": "16-5808 TPG",
    "hex": "#84978E",
    "collection": "Alto Verão 2027",
    "aliases": [],
    "notes": "",
    "origin": "Preenchimento vetorial do PDF fornecido pela PLN; simulação digital.",
    "source": {
      "key": "alto-verao-2027",
      "file": "CORES ALTO VERÃO 27.pdf",
      "page": 1,
      "position": 17,
      "originalName": "ICEBERG GREEN",
      "originalPantone": "16-5808 TPG"
    },
    "issues": []
  },
  {
    "sourceKey": "inverno-2027:1",
    "name": "PRETO",
    "internalCode": "",
    "pantone": "",
    "hex": "#000000",
    "collection": "Inverno 2027",
    "aliases": [],
    "notes": "",
    "origin": "Preenchimento vetorial do PDF fornecido pela PLN; simulação digital.",
    "source": {
      "key": "inverno-2027",
      "file": "CARTELA DE CORES INVERNO 2027.pdf",
      "page": 1,
      "position": 1,
      "originalName": "PRETO",
      "originalPantone": ""
    },
    "issues": [
      "Pantone não informado na fonte.",
      "PRETO aparece duas vezes nesta cartela; consolide somente após conferir."
    ]
  },
  {
    "sourceKey": "inverno-2027:2",
    "name": "CREME",
    "internalCode": "",
    "pantone": "12-0602 TPG",
    "hex": "#F6F8F3",
    "collection": "Inverno 2027",
    "aliases": [],
    "notes": "",
    "origin": "Preenchimento vetorial do PDF fornecido pela PLN; simulação digital.",
    "source": {
      "key": "inverno-2027",
      "file": "CARTELA DE CORES INVERNO 2027.pdf",
      "page": 1,
      "position": 2,
      "originalName": "CREME",
      "originalPantone": "12-0602 TPG"
    },
    "issues": []
  },
  {
    "sourceKey": "inverno-2027:3",
    "name": "CHUMBO",
    "internalCode": "",
    "pantone": "19-3906 TPG",
    "hex": "#4A4B4D",
    "collection": "Inverno 2027",
    "aliases": [],
    "notes": "",
    "origin": "Preenchimento vetorial do PDF fornecido pela PLN; simulação digital.",
    "source": {
      "key": "inverno-2027",
      "file": "CARTELA DE CORES INVERNO 2027.pdf",
      "page": 1,
      "position": 3,
      "originalName": "CHUMBO",
      "originalPantone": "19-3906 TPG"
    },
    "issues": []
  },
  {
    "sourceKey": "inverno-2027:4",
    "name": "CARAFE",
    "internalCode": "",
    "pantone": "19-1116 TPG",
    "hex": "#553B28",
    "collection": "Inverno 2027",
    "aliases": [],
    "notes": "",
    "origin": "Preenchimento vetorial do PDF fornecido pela PLN; simulação digital.",
    "source": {
      "key": "inverno-2027",
      "file": "CARTELA DE CORES INVERNO 2027.pdf",
      "page": 1,
      "position": 4,
      "originalName": "CARAFE",
      "originalPantone": "19-1116 TPG"
    },
    "issues": []
  },
  {
    "sourceKey": "inverno-2027:5",
    "name": "CAQUI PEDREIRA",
    "internalCode": "",
    "pantone": "15-1304 TPG",
    "hex": "#B7A794",
    "collection": "Inverno 2027",
    "aliases": [],
    "notes": "",
    "origin": "Preenchimento vetorial do PDF fornecido pela PLN; simulação digital.",
    "source": {
      "key": "inverno-2027",
      "file": "CARTELA DE CORES INVERNO 2027.pdf",
      "page": 1,
      "position": 5,
      "originalName": "CAQUI PEDREIRA",
      "originalPantone": "15-1304 TPG"
    },
    "issues": [
      "O nome possui códigos diferentes nas cartelas de 2027. Conferir a origem antes de associar."
    ]
  },
  {
    "sourceKey": "inverno-2027:6",
    "name": "PRETO",
    "internalCode": "",
    "pantone": "",
    "hex": "#000000",
    "collection": "Inverno 2027",
    "aliases": [],
    "notes": "",
    "origin": "Preenchimento vetorial do PDF fornecido pela PLN; simulação digital.",
    "source": {
      "key": "inverno-2027",
      "file": "CARTELA DE CORES INVERNO 2027.pdf",
      "page": 1,
      "position": 6,
      "originalName": "PRETO",
      "originalPantone": ""
    },
    "issues": [
      "Pantone não informado na fonte.",
      "PRETO aparece duas vezes nesta cartela; consolide somente após conferir."
    ]
  },
  {
    "sourceKey": "inverno-2027:7",
    "name": "BAUNILHA",
    "internalCode": "",
    "pantone": "13-0907 TPG",
    "hex": "#D5C9B9",
    "collection": "Inverno 2027",
    "aliases": [],
    "notes": "",
    "origin": "Preenchimento vetorial do PDF fornecido pela PLN; simulação digital.",
    "source": {
      "key": "inverno-2027",
      "file": "CARTELA DE CORES INVERNO 2027.pdf",
      "page": 1,
      "position": 7,
      "originalName": "BAUNILHA",
      "originalPantone": "13-0907 TPG"
    },
    "issues": []
  },
  {
    "sourceKey": "inverno-2027:8",
    "name": "MARINHO",
    "internalCode": "",
    "pantone": "19-3927 TPG",
    "hex": "#0D2B43",
    "collection": "Inverno 2027",
    "aliases": [],
    "notes": "",
    "origin": "Preenchimento vetorial do PDF fornecido pela PLN; simulação digital.",
    "source": {
      "key": "inverno-2027",
      "file": "CARTELA DE CORES INVERNO 2027.pdf",
      "page": 1,
      "position": 8,
      "originalName": "MARINHO",
      "originalPantone": "19-3927 TPG"
    },
    "issues": [
      "O Pantone de MARINHO muda entre as coleções de 2026 e 2027."
    ]
  },
  {
    "sourceKey": "inverno-2027:9",
    "name": "VERDE MUSGO",
    "internalCode": "",
    "pantone": "19-0414 TPG",
    "hex": "#424236",
    "collection": "Inverno 2027",
    "aliases": [],
    "notes": "",
    "origin": "Preenchimento vetorial do PDF fornecido pela PLN; simulação digital.",
    "source": {
      "key": "inverno-2027",
      "file": "CARTELA DE CORES INVERNO 2027.pdf",
      "page": 1,
      "position": 9,
      "originalName": "VERDE MUSGO",
      "originalPantone": "19-0414 TPG"
    },
    "issues": [
      "Este Pantone aparece com nomes diferentes entre as cartelas de 2027."
    ]
  },
  {
    "sourceKey": "inverno-2027:10",
    "name": "MARSALA",
    "internalCode": "",
    "pantone": "19-1534 TPG",
    "hex": "#41101B",
    "collection": "Inverno 2027",
    "aliases": [],
    "notes": "",
    "origin": "Preenchimento vetorial do PDF fornecido pela PLN; simulação digital.",
    "source": {
      "key": "inverno-2027",
      "file": "CARTELA DE CORES INVERNO 2027.pdf",
      "page": 1,
      "position": 10,
      "originalName": "MARSALA",
      "originalPantone": "19-1534 TPG"
    },
    "issues": []
  },
  {
    "sourceKey": "inverno-2027:11",
    "name": "VERDE FARTO",
    "internalCode": "",
    "pantone": "19-5414 TPG",
    "hex": "#2E5050",
    "collection": "Inverno 2027",
    "aliases": [],
    "notes": "",
    "origin": "Preenchimento vetorial do PDF fornecido pela PLN; simulação digital.",
    "source": {
      "key": "inverno-2027",
      "file": "CARTELA DE CORES INVERNO 2027.pdf",
      "page": 1,
      "position": 11,
      "originalName": "VERDE FARTO",
      "originalPantone": "19-5414 TPG"
    },
    "issues": []
  },
  {
    "sourceKey": "inverno-2027:12",
    "name": "CINZA",
    "internalCode": "",
    "pantone": "14-4107 TPG",
    "hex": "#B9BBBB",
    "collection": "Inverno 2027",
    "aliases": [],
    "notes": "",
    "origin": "Preenchimento vetorial do PDF fornecido pela PLN; simulação digital.",
    "source": {
      "key": "inverno-2027",
      "file": "CARTELA DE CORES INVERNO 2027.pdf",
      "page": 1,
      "position": 12,
      "originalName": "CINZA",
      "originalPantone": "14-4107 TPG"
    },
    "issues": []
  },
  {
    "sourceKey": "inverno-2026:1",
    "name": "PRETO",
    "internalCode": "",
    "pantone": "",
    "hex": "#000000",
    "collection": "Inverno 2026",
    "aliases": [],
    "notes": "",
    "origin": "Preenchimento vetorial do PDF fornecido pela PLN; simulação digital.",
    "source": {
      "key": "inverno-2026",
      "file": "CARTELA DE CORES INVERNO 2026.pdf",
      "page": 1,
      "position": 1,
      "originalName": "PRETO",
      "originalPantone": ""
    },
    "issues": [
      "Pantone não informado na fonte."
    ]
  },
  {
    "sourceKey": "inverno-2026:2",
    "name": "BRANCO",
    "internalCode": "",
    "pantone": "",
    "hex": "#FFFFFF",
    "collection": "Inverno 2026",
    "aliases": [],
    "notes": "",
    "origin": "Preenchimento vetorial do PDF fornecido pela PLN; simulação digital.",
    "source": {
      "key": "inverno-2026",
      "file": "CARTELA DE CORES INVERNO 2026.pdf",
      "page": 1,
      "position": 2,
      "originalName": "BRANCO",
      "originalPantone": ""
    },
    "issues": [
      "Pantone não informado na fonte."
    ]
  },
  {
    "sourceKey": "inverno-2026:3",
    "name": "CHUMBO",
    "internalCode": "",
    "pantone": "",
    "hex": "#4F4F4F",
    "collection": "Inverno 2026",
    "aliases": [],
    "notes": "",
    "origin": "Preenchimento vetorial do PDF fornecido pela PLN; simulação digital.",
    "source": {
      "key": "inverno-2026",
      "file": "CARTELA DE CORES INVERNO 2026.pdf",
      "page": 1,
      "position": 3,
      "originalName": "CHUMBO",
      "originalPantone": ""
    },
    "issues": [
      "Pantone não informado na fonte."
    ]
  },
  {
    "sourceKey": "inverno-2026:4",
    "name": "ARGENTO",
    "internalCode": "",
    "pantone": "14-0002 TPG",
    "hex": "#CAC2BA",
    "collection": "Inverno 2026",
    "aliases": [],
    "notes": "",
    "origin": "Preenchimento vetorial do PDF fornecido pela PLN; simulação digital.",
    "source": {
      "key": "inverno-2026",
      "file": "CARTELA DE CORES INVERNO 2026.pdf",
      "page": 1,
      "position": 4,
      "originalName": "ARGENTO",
      "originalPantone": "14-0002 TPG"
    },
    "issues": []
  },
  {
    "sourceKey": "inverno-2026:5",
    "name": "MARINHO",
    "internalCode": "",
    "pantone": "19-3921 TPG",
    "hex": "#0D2B43",
    "collection": "Inverno 2026",
    "aliases": [],
    "notes": "",
    "origin": "Preenchimento vetorial do PDF fornecido pela PLN; simulação digital.",
    "source": {
      "key": "inverno-2026",
      "file": "CARTELA DE CORES INVERNO 2026.pdf",
      "page": 1,
      "position": 5,
      "originalName": "MARINHO",
      "originalPantone": "19-3921 TPG"
    },
    "issues": [
      "O Pantone de MARINHO muda entre as coleções de 2026 e 2027."
    ]
  },
  {
    "sourceKey": "inverno-2026:6",
    "name": "VERMELHO",
    "internalCode": "",
    "pantone": "19-1664 TPG",
    "hex": "#BF1A32",
    "collection": "Inverno 2026",
    "aliases": [],
    "notes": "",
    "origin": "Preenchimento vetorial do PDF fornecido pela PLN; simulação digital.",
    "source": {
      "key": "inverno-2026",
      "file": "CARTELA DE CORES INVERNO 2026.pdf",
      "page": 1,
      "position": 6,
      "originalName": "VERMELHO",
      "originalPantone": "19-1664 TPG"
    },
    "issues": []
  },
  {
    "sourceKey": "inverno-2026:7",
    "name": "CHINCHILLA",
    "internalCode": "",
    "pantone": "17-1009 TPG",
    "hex": "#988978",
    "collection": "Inverno 2026",
    "aliases": [],
    "notes": "",
    "origin": "Preenchimento vetorial do PDF fornecido pela PLN; simulação digital.",
    "source": {
      "key": "inverno-2026",
      "file": "CARTELA DE CORES INVERNO 2026.pdf",
      "page": 1,
      "position": 7,
      "originalName": "CHINCHILLA",
      "originalPantone": "17-1009 TPG"
    },
    "issues": []
  },
  {
    "sourceKey": "inverno-2026:8",
    "name": "OCRE",
    "internalCode": "",
    "pantone": "16-1438 TPG",
    "hex": "#A47044",
    "collection": "Inverno 2026",
    "aliases": [],
    "notes": "",
    "origin": "Preenchimento vetorial do PDF fornecido pela PLN; simulação digital.",
    "source": {
      "key": "inverno-2026",
      "file": "CARTELA DE CORES INVERNO 2026.pdf",
      "page": 1,
      "position": 8,
      "originalName": "OCRE",
      "originalPantone": "16-1438 TPG"
    },
    "issues": []
  },
  {
    "sourceKey": "inverno-2026:9",
    "name": "CARAFE",
    "internalCode": "",
    "pantone": "19-1116 TPG",
    "hex": "#3D2413",
    "collection": "Inverno 2026",
    "aliases": [],
    "notes": "",
    "origin": "Preenchimento vetorial do PDF fornecido pela PLN; simulação digital.",
    "source": {
      "key": "inverno-2026",
      "file": "CARTELA DE CORES INVERNO 2026.pdf",
      "page": 1,
      "position": 9,
      "originalName": "CARAFE",
      "originalPantone": "19-1116 TPG"
    },
    "issues": []
  },
  {
    "sourceKey": "inverno-2026:10",
    "name": "MARSALA",
    "internalCode": "",
    "pantone": "19-1534 TPG",
    "hex": "#73282D",
    "collection": "Inverno 2026",
    "aliases": [],
    "notes": "",
    "origin": "Preenchimento vetorial do PDF fornecido pela PLN; simulação digital.",
    "source": {
      "key": "inverno-2026",
      "file": "CARTELA DE CORES INVERNO 2026.pdf",
      "page": 1,
      "position": 10,
      "originalName": "MARSALA",
      "originalPantone": "19-1534 TPG"
    },
    "issues": []
  },
  {
    "sourceKey": "inverno-2026:11",
    "name": "MUSTANG",
    "internalCode": "",
    "pantone": "19-1230 TPG",
    "hex": "#6E493A",
    "collection": "Inverno 2026",
    "aliases": [],
    "notes": "",
    "origin": "Preenchimento vetorial do PDF fornecido pela PLN; simulação digital.",
    "source": {
      "key": "inverno-2026",
      "file": "CARTELA DE CORES INVERNO 2026.pdf",
      "page": 1,
      "position": 11,
      "originalName": "MUSTANG",
      "originalPantone": "19-1230 TPG"
    },
    "issues": []
  },
  {
    "sourceKey": "inverno-2026:12",
    "name": "LILAS",
    "internalCode": "",
    "pantone": "15-3807 TPX",
    "hex": "#BDB8CA",
    "collection": "Inverno 2026",
    "aliases": [],
    "notes": "",
    "origin": "Preenchimento vetorial do PDF fornecido pela PLN; simulação digital.",
    "source": {
      "key": "inverno-2026",
      "file": "CARTELA DE CORES INVERNO 2026.pdf",
      "page": 1,
      "position": 12,
      "originalName": "LILAS",
      "originalPantone": "15-3807 TPX"
    },
    "issues": []
  },
  {
    "sourceKey": "inverno-2026:13",
    "name": "VERDE BURNETE",
    "internalCode": "",
    "pantone": "18-5308 TPG",
    "hex": "#486B67",
    "collection": "Inverno 2026",
    "aliases": [],
    "notes": "",
    "origin": "Preenchimento vetorial do PDF fornecido pela PLN; simulação digital.",
    "source": {
      "key": "inverno-2026",
      "file": "CARTELA DE CORES INVERNO 2026.pdf",
      "page": 1,
      "position": 13,
      "originalName": "VERDE BURNETE",
      "originalPantone": "18-5308 TPG"
    },
    "issues": []
  },
  {
    "sourceKey": "inverno-2026:14",
    "name": "DENIM",
    "internalCode": "",
    "pantone": "",
    "hex": "#798DA5",
    "collection": "Inverno 2026",
    "aliases": [],
    "notes": "",
    "origin": "Preenchimento vetorial do PDF fornecido pela PLN; simulação digital.",
    "source": {
      "key": "inverno-2026",
      "file": "CARTELA DE CORES INVERNO 2026.pdf",
      "page": 1,
      "position": 14,
      "originalName": "DENIM",
      "originalPantone": ""
    },
    "issues": [
      "Pantone não informado na fonte."
    ]
  },
  {
    "sourceKey": "inverno-2026:15",
    "name": "CREME",
    "internalCode": "",
    "pantone": "",
    "hex": "#ECE3D2",
    "collection": "Inverno 2026",
    "aliases": [],
    "notes": "",
    "origin": "Preenchimento vetorial do PDF fornecido pela PLN; simulação digital.",
    "source": {
      "key": "inverno-2026",
      "file": "CARTELA DE CORES INVERNO 2026.pdf",
      "page": 1,
      "position": 15,
      "originalName": "CREME",
      "originalPantone": ""
    },
    "issues": [
      "Pantone não informado na fonte."
    ]
  },
  {
    "sourceKey": "inverno-2026:16",
    "name": "VERDE CANION",
    "internalCode": "",
    "pantone": "",
    "hex": "#434237",
    "collection": "Inverno 2026",
    "aliases": [],
    "notes": "",
    "origin": "Preenchimento vetorial do PDF fornecido pela PLN; simulação digital.",
    "source": {
      "key": "inverno-2026",
      "file": "CARTELA DE CORES INVERNO 2026.pdf",
      "page": 1,
      "position": 16,
      "originalName": "VERDE CANION",
      "originalPantone": ""
    },
    "issues": [
      "Pantone não informado na fonte."
    ]
  },
  {
    "sourceKey": "inverno-2026:17",
    "name": "OLD ROSE",
    "internalCode": "",
    "pantone": "17-1518 TPX",
    "hex": "#B57B77",
    "collection": "Inverno 2026",
    "aliases": [],
    "notes": "",
    "origin": "Preenchimento vetorial do PDF fornecido pela PLN; simulação digital.",
    "source": {
      "key": "inverno-2026",
      "file": "CARTELA DE CORES INVERNO 2026.pdf",
      "page": 1,
      "position": 17,
      "originalName": "OLD ROSE",
      "originalPantone": "17-1518 TPX"
    },
    "issues": []
  }
];
