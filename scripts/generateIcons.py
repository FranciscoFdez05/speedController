"""Genera los iconos PNG de la extensión solo con la librería estándar.

Dibuja un cuadrado redondeado con el símbolo de avance rápido y lo exporta en los
tamaños que pide el manifest.

Example:
    python scripts/generateIcons.py
"""

import logging
import struct
import zlib
from pathlib import Path

logger = logging.getLogger(__name__)

iconsPath = Path(__file__).resolve().parent.parent / "extension" / "icons"
iconSizes = (16, 48, 128)
backgroundColor = (194, 65, 12)
symbolColor = (255, 255, 255)
cornerRadius = 0.22
# Cada triángulo apunta a la derecha: (x inicial, x de la punta, semialtura).
triangles = ((0.20, 0.52, 0.25), (0.49, 0.81, 0.25))
samplesPerAxis = 8


def isInsideSquare(x: float, y: float) -> bool:
    """Indica si el punto cae dentro del cuadrado redondeado de lado 1."""
    distanceX = max(cornerRadius - x, x - (1 - cornerRadius), 0)
    distanceY = max(cornerRadius - y, y - (1 - cornerRadius), 0)
    return distanceX**2 + distanceY**2 <= cornerRadius**2


def isInsideSymbol(x: float, y: float) -> bool:
    """Indica si el punto cae dentro de alguno de los dos triángulos."""
    return any(
        startX <= x <= tipX and abs(y - 0.5) <= halfHeight * (tipX - x) / (tipX - startX)
        for startX, tipX, halfHeight in triangles
    )


def renderPixel(column: int, row: int, size: int) -> bytes:
    """Calcula un píxel RGBA promediando varias muestras para suavizar los bordes.

    Args:
        column: Columna del píxel.
        row: Fila del píxel.
        size: Lado del icono en píxeles.

    Returns:
        Los cuatro bytes RGBA del píxel.
    """
    squareSamples = 0
    symbolSamples = 0
    for sampleRow in range(samplesPerAxis):
        for sampleColumn in range(samplesPerAxis):
            x = (column + (sampleColumn + 0.5) / samplesPerAxis) / size
            y = (row + (sampleRow + 0.5) / samplesPerAxis) / size
            if isInsideSquare(x, y):
                squareSamples += 1
                symbolSamples += isInsideSymbol(x, y)
    if squareSamples == 0:
        return bytes(4)
    symbolRatio = symbolSamples / squareSamples
    color = (
        round(background + (symbol - background) * symbolRatio)
        for background, symbol in zip(backgroundColor, symbolColor, strict=True)
    )
    return bytes((*color, round(255 * squareSamples / samplesPerAxis**2)))


def buildChunk(chunkType: bytes, data: bytes) -> bytes:
    """Construye un bloque PNG: longitud, tipo, datos y CRC."""
    checksum = zlib.crc32(chunkType + data)
    return struct.pack(">I", len(data)) + chunkType + data + struct.pack(">I", checksum)


def buildPng(size: int) -> bytes:
    """Genera el contenido de un icono PNG cuadrado.

    Args:
        size: Lado del icono en píxeles.

    Returns:
        Contenido del archivo PNG, en RGBA de 8 bits por canal.
    """
    # Cada fila empieza con un byte que indica el filtro; 0 es "sin filtro".
    rows = b"".join(
        b"\x00" + b"".join(renderPixel(column, row, size) for column in range(size))
        for row in range(size)
    )
    header = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    return (
        b"\x89PNG\r\n\x1a\n"
        + buildChunk(b"IHDR", header)
        + buildChunk(b"IDAT", zlib.compress(rows, 9))
        + buildChunk(b"IEND", b"")
    )


def main() -> None:
    """Escribe todos los iconos en la carpeta de la extensión."""
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    iconsPath.mkdir(parents=True, exist_ok=True)
    for size in iconSizes:
        iconPath = iconsPath / f"icon{size}.png"
        iconPath.write_bytes(buildPng(size))
        logger.info("Generado %s", iconPath)


if __name__ == "__main__":
    main()
