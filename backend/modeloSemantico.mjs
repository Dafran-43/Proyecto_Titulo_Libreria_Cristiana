
import { pipeline } from '@huggingface/transformers';

export const MODELO = 'intfloat/multilingual-e5-small';

const MODELO_ONNX = 'Xenova/multilingual-e5-small';

let extractorPromise = null;

// Cargar el modelo una sola vez.
async function cargarModelo() {
    if (!extractorPromise) {
        console.log('Cargando modelo semántico...');

        extractorPromise = pipeline(
            'feature-extraction',
            MODELO_ONNX,
            {
                device: 'cpu',
                dtype: 'q8'
            }
        ).catch(error => {
            extractorPromise = null;
            throw error;
        });
    }

    return extractorPromise;
}

// Generar un vector semántico de 384 dimensiones.
export async function generarEmbedding(
    texto,
    tipo = 'passage'
) {
    if (typeof texto !== 'string' || !texto.trim()) {
        throw new Error('El texto no puede estar vacío.');
    }

    if (!['query', 'passage'].includes(tipo)) {
        throw new Error('Tipo de texto no válido.');
    }

    const extractor = await cargarModelo();

    const resultado = await extractor(
        `${tipo}: ${texto.trim()}`,
        {
            pooling: 'mean',
            normalize: true
        }
    );

    const vector = Array.from(resultado.data);

    if (
        vector.length !== 384 ||
        !vector.every(Number.isFinite) ||
        !vector.some(valor => valor !== 0)
    ) {
        throw new Error('El vector generado no es válido.');
    }

    return vector;
}
