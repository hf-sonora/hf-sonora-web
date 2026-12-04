# Backend de /pitch

Recibe los pitches de https://hackersfounders.mx/pitch (un link o un PDF de máximo 10 MB) para el próximo meetup. Es el "flagship stack" de Eddy sin Cognito (el formulario es público): S3 + API Gateway + Lambda + DynamoDB, con SST v3, en la cuenta de AWS propia `hf-sonora`.

| Qué    | Dónde                                                                                                                                                                 |
| ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| API    | `POST /pitch` (guarda el link o regresa el presigned POST del PDF), `POST /pitch/confirm`                                                                             |
| Límite | 3 envíos por navegador por meetup (id en `localStorage`), y 10 por IP como red de seguridad                                                                           |
| PDFs   | Bucket privado `PitchFiles`, llave `pitches/<evento>/<id>.pdf`. S3 rechaza más de 10 MB o algo que no sea `application/pdf`; `confirm` revisa que empiece con `%PDF-` |
| Datos  | Tabla `Pitches`. Nunca se publica ni se sube al repo                                                                                                                  |

## Comandos (en la Mac de Eddy, perfil `hf-sonora`)

```bash
cd backend && npm ci
npm run deploy        # stage production (retain + protect)
npm run pitches       # lista de pitches del último meetup, con links de descarga de 7 días
npm run pitches -- 2027-01-28-por-confirmar
```

Después del primer deploy, la URL del API (`api` en la salida) va en la variable del repo `PITCH_API_URL` (Settings → Secrets and variables → Actions → Variables). El workflow de deploy la pasa al build como `PUBLIC_PITCH_API_URL`. Sin esa variable, `/pitch` dice "Muy pronto".
