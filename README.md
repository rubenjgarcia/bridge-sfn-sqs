## Bridge Step Functions ↔ SQS con EventBridge Pipes

Este proyecto despliega una arquitectura que conecta dos Step Functions usando SQS y EventBridge Pipes para coordinar trabajos asíncronos con callback mediante Task Token.

Este repositorio es un ejemplo de código que reciben los que están apuntados a la newsletter de ElevateOps donde aprenden AWS como un PRO.

📥 [Apúntate aquí](https://elevateops.rubenjgarcia.cloud/)

### ¿Qué problema resuelve?
- Orquestar trabajos asíncronos: una máquina de estados (A) encola trabajos y espera a que otra máquina (B) los procese y notifique la finalización usando `SendTaskSuccess` con Task Token.
- Desacoplar productores y consumidores usando SQS y un Pipe que arranca la ejecución de B con el cuerpo del mensaje.

### Componentes
- SQS `WorkQueue`: cola de trabajo.
- Step Function A (`StateMachineA`):
  - Envía un mensaje por cada ítem a SQS con `WAIT_FOR_TASK_TOKEN` (incluye `token` y `payload`).
  - Usa un estado `Map` para paralelizar envíos y espera el callback.
- EventBridge Pipe: SQS → Step Function B
  - Lee mensajes de SQS y arranca ejecuciones de B.
  - `inputTemplate: '<$.body>'` pasa el JSON del mensaje como input de B.
- Step Function B (`StateMachineB`):
  - Simula trabajo (estado `Pass`), y llama `SendTaskSuccess` a A con un `output` que incluye un timestamp ISO (`processedAt`) obtenido de `$$.State.EnteredTime`.

### Flujo
1) A recibe `items` en la entrada y para cada ítem envía un mensaje a SQS con el `taskToken` y `payload`.
2) El Pipe lee el mensaje y arranca B con `{ token, payload }`.
3) B “procesa” el trabajo y ejecuta `SendTaskSuccess` con `taskToken` y un `output` como:
```json
{
  "status": "OK",
  "processedAt": "2025-10-06T12:34:56.789Z",
  "payload": { /* eco del payload original */ },
  "result": { "processed": true }
}
```
4) A recibe el callback y continúa hasta `AllDone`.

### Casos de uso
- Patrones fan-out/fan-in con confirmación de trabajos.
- Integraciones donde un componente externo procesa y responde por callback (Task Token).
- Sustituir Lambdas “puente” por Pipes gestionados para arrancar Step Functions.

### Despliegue
Requisitos: Node.js, AWS CLI configurado, cuenta/region correcta.

```bash
npm install
npm run build
npx cdk synth
npx cdk deploy
```

Si nunca has usado CDK en la cuenta/region, haz bootstrap antes:
```bash
npx cdk bootstrap
```

### Ejecución de prueba
Inicia una ejecución de A con un conjunto de items:
```json
{
  "items": [
    { "id": 1, "foo": "bar" },
    { "id": 2, "foo": "baz" }
  ]
}
```

La task `SendMessageAndWait` se encarga de adjuntar el `taskToken` al mensaje para B, no necesitas incluirlo en la entrada.

### Notas importantes
- Permisos `SendTaskSuccess`: AWS limita el control por recurso; si usas restricciones, valida que B tenga permisos efectivos para llamar a `states:SendTaskSuccess`.
- Timestamps: `processedAt` se rellena con `$$.State.EnteredTime` (ISO-8601). Si prefieres `finishedAt` o epoch, adapta el estado o añade una Lambda transformadora.
- Timeouts/visibilidad: ajusta `visibilityTimeout` de SQS y los `timeout` de las máquinas según tus SLAs.
- Observabilidad: activa CloudWatch Logs y X-Ray si necesitas trazabilidad detallada.
- Fiabilidad: considera añadir DLQ a SQS y políticas de reintento/captura en los estados críticos.

### Desarrollo
```bash
npm run watch    # compila en modo watch
npm test         # tests (si aplican)
```

### Limpieza
```bash
npx cdk destroy
```

# 