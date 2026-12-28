
import dotenv from 'dotenv';
import pg from 'pg';

import {
    generarEmbedding,
    MODELO
} from './modeloSemantico.mjs';

dotenv.config();

const { Pool } = pg;

if (!process.env.DATABASE_URL) {
    throw new Error(
        'DATABASE_URL no está configurada.'
    );
}

const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: {
        rejectUnauthorized: true
    }
});

// Información temática complementaria.
const descripciones = {
    1: `Fundamentos del cristianismo,
        introducción a la fe cristiana,
        apologética, creencias cristianas,
        dudas sobre Dios, valores cristianos
        y formación espiritual.`,

    2: `Camino de la vida cristiana,
        perseverancia, tentaciones,
        dificultades espirituales, salvación,
        esperanza y crecimiento espiritual.`,

    3: `Vida de oración, comunión con Dios,
        intercesión, intimidad espiritual,
        comunicación con Dios, disciplina
        de oración y fortalecimiento de la fe.`,

    4: `Atributos de Dios, santidad,
        soberanía, carácter divino,
        reverencia, adoración y
        conocimiento teológico.`,

    5: `Misiones cristianas, evangelismo,
        vocación, servicio a Dios,
        obediencia, sacrificio,
        entrega y compromiso misionero.`
};

async function procesarLibros() {
    let cliente;

    try {
        console.log('Conectando con Neon...');

        const resultado = await pool.query(`
            SELECT id_libro, titulo, descripcion
            FROM public.libros
            WHERE activo = true
            ORDER BY id_libro
        `);

        console.log(
            `Libros encontrados: ${resultado.rows.length}`
        );

        if (resultado.rows.length === 0) {
            throw new Error('No existen libros activos.');
        }

        const registros = [];

        for (const libro of resultado.rows) {

            console.log(
                `Procesando: ${libro.titulo}`
            );

            const textoSemantico = [
                libro.titulo,
                libro.descripcion || '',
                descripciones[libro.id_libro] || ''
            ].join(' ').replace(/\s+/g, ' ').trim();

            const vector = await generarEmbedding(
                textoSemantico,
                'passage'
            );

            registros.push({
                id: libro.id_libro,
                texto: textoSemantico,
                vector: JSON.stringify(vector)
            });

            console.log(
                `Vector generado: ${vector.length} dimensiones`
            );
        }

        // Guardar únicamente cuando todos los
        // vectores hayan sido generados.
        cliente = await pool.connect();

        await cliente.query('BEGIN');

        for (const registro of registros) {

            await cliente.query(`
                INSERT INTO public.libros_semantica (
                    id_libro,
                    texto_semantico,
                    embedding,
                    modelo_embedding,
                    fecha_actualizacion
                )
                VALUES (
                    $1, $2, $3::vector, $4, NOW()
                )
                ON CONFLICT (id_libro)
                DO UPDATE SET
                    texto_semantico =
                        EXCLUDED.texto_semantico,
                    embedding =
                        EXCLUDED.embedding,
                    modelo_embedding =
                        EXCLUDED.modelo_embedding,
                    fecha_actualizacion = NOW()
            `, [
                registro.id,
                registro.texto,
                registro.vector,
                MODELO
            ]);
        }

        await cliente.query('COMMIT');

        console.log('------------------------------');
        console.log('PROCESO FINALIZADO CORRECTAMENTE');
        console.log(
            `Libros procesados: ${registros.length}`
        );
        console.log('Dimensiones por vector: 384');
        console.log('Embeddings almacenados en Neon.');
        console.log('------------------------------');

    } catch (error) {

        if (cliente) {
            await cliente.query('ROLLBACK');
        }

        console.error('Error:', error.message);
        process.exitCode = 1;

    } finally {

        if (cliente) {
            cliente.release();
        }

        await pool.end();
    }
}

procesarLibros();
