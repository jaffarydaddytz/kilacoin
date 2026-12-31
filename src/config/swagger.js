import { readFileSync } from 'node:fs';
import swaggerUi from 'swagger-ui-express';
import YAML from 'yaml';

export const openapi = YAML.parse(
    readFileSync(
        new URL('../../docs/openapi.yaml', import.meta.url),
        'utf8'
    )
);

export function mountDocumentation(app) {
    app.get('/api/docs/openapi.json', (req, res) => {
        res.json(openapi);
    });

    app.use(
        '/api/docs',
        swaggerUi.serve,
        swaggerUi.setup(openapi, {
            customSiteTitle: 'KilaCoin API Documentation',
            swaggerOptions: {
                persistAuthorization: false,
                displayRequestDuration: true,
                docExpansion: 'none',
                filter: true
            }
        })
    );
}