# Envío gobernado por WhatsApp

Envío proactivo desde el número del estudio (puente Baileys en el servidor) con aprobación
humana previa del texto exacto. No hay endpoint HTTP nuevo ni segunda sesión de WhatsApp:
se encola una fila aprobada en `veridis_runtime_v1.whatsapp_outbox` y el puente que ya corre
en el servicio la despacha por su socket conectado (revisa la bandeja cada 5 segundos).

## Reglas

- La aprobación es por envío y por texto exacto: destinatario + mensajes quedan atados por
  `content_hash`. Si la fila se altera después de aprobada, no se envía.
- La aprobación vence a las 24 horas. Un texto aprobado ayer no autoriza enviarlo mañana.
- El aprobador debe ser humano con grants vigentes `approval.decide` y
  `external.communicate` sobre `workflow:office-pilot`, y `whatsapp-bridge` debe tener
  `external.communicate`. Se verifica al encolar y otra vez al despachar: revocar un grant
  entre la aprobación y el envío detiene el mensaje.
- `idempotencyKey` única por envío: reintentar el comando con la misma llave y el mismo
  contenido no duplica; con otro contenido, se rechaza.
- Sin reintentos automáticos. Si algo falla a mitad de una secuencia, la fila queda
  `failed` con los ids ya entregados y un humano decide si se reenvía lo que falta.
- Los mensajes a clientes van en mensajes cortos separados, como plática real, nunca un
  solo bloque. Máximo 10 mensajes de 2,000 caracteres por envío.
- Todo queda auditado en `veridis_runtime_v1.audit` (`whatsapp.send.approved`,
  `whatsapp.send.sent`, `whatsapp.send.failed`) con destinatario enmascarado.

## Uso

Comando administrativo local en el servidor (como `provision`): nunca se expone por HTTP
ni lo invocan agentes por su cuenta. Quien lo corre ya obtuvo la aprobación fuera de Corp
(hoy: Adrian aprobando en su chat con Muse) y la declara en el archivo de entrada.

```bash
npx tsx src/runtime/cli.ts whatsapp-send-approved /ruta/al/envio.json
npx tsx src/runtime/cli.ts whatsapp-outbox-status <id>
```

El primer comando encola y espera hasta 90 segundos a que el puente despache; imprime el
registro final en JSON (`status: "sent"` con `providerMessageIds` si salió). Si el puente
está desconectado, la fila espera en `approved` hasta reconectar o vencer.

Ejemplo de `envio.json` (el JID real nunca va en el repo):

```json
{
  "recipientJid": "5210000000000@s.whatsapp.net",
  "recipientLabel": "Paulina (Mohoveri)",
  "messages": ["Hola Paulina, soy Adrian", "¿Me pasas los clips de hoy?"],
  "requestedBy": { "kind": "service", "id": "muse" },
  "approval": {
    "approvedBy": { "kind": "human", "id": "adrian" },
    "approvedAt": "2026-12-16T16:30:00-07:00",
    "source": "muse-chat",
    "note": "Texto aprobado tal cual en el chat"
  },
  "idempotencyKey": "mohoveri-clips-2026-12-16-1"
}
```

El JID puede ser `@s.whatsapp.net`, `@lid` o `@g.us` (grupo). Para clientes, resolver el
número desde la fuente real (Core/HighLevel/contacto confirmado) antes de encolar; nunca
adivinar un número.

## Directorio de personas y grupos

`whatsapp_contacts` y `whatsapp_groups` (ver `src/runtime/whatsapp-contacts.ts`) identifican
cada JID con nombre, tipo, rol y temas. El puente refresca los grupos donde participa el
número del estudio al conectar — equipo interno, boletines para medios de comunicación y
demás — y captura el nombre de perfil de quien escribe, sin pisar lo confirmado por un
humano. Los JID completos viven solo en la base; CLI y logs van enmascarados.

```bash
npx tsx src/runtime/cli.ts whatsapp-contacts [tema]
npx tsx src/runtime/cli.ts whatsapp-groups [tema|bulletin|team]
npx tsx src/runtime/cli.ts whatsapp-contact-set archivo.json
npx tsx src/runtime/cli.ts whatsapp-group-set archivo.json
npx tsx src/runtime/cli.ts whatsapp-send-to "Clara Camacho" envio.json
npx tsx src/runtime/cli.ts whatsapp-send-to "Nombre del grupo" envio.json
```

Para grupos, `envio.json` lleva `"targetType": "group"`. La aprobación sigue siendo por
texto exacto y destinatario, igual que a una persona.
