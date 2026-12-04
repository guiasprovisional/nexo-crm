# Clase: GitHub como fuente de verdad

Material de clase para el proyecto **Nexo CRM**. Repositorio: `AsterNodeLab/nexo-crm`. Rama principal: `main`.

El objetivo de esta clase es que cualquier persona del equipo pueda contribuir con seguridad: trabajar en su propia copia, pedir revisión, dejar que las pruebas automáticas hablen y solo entonces integrar el cambio en `main`.

---

## 1. Una analogía para todo lo demás

Imagina un **archivador compartido** en una oficina.

- El **repositorio** es el archivador: contiene todas las hojas del proyecto y el historial de quién puso cada una.
- Un **commit** es una foto fechada de esas hojas, con el nombre de quien la tomó y un mensaje que explica el cambio. Si algo se rompe, se puede volver a una foto anterior.
- Una **rama** es fotocopiar el archivador para trabajar en la copia sin mover el original. Varias personas pueden trabajar a la vez sin pisarse.
- Un **pull request (PR)** es dejar la copia sobre el escritorio del revisor con una nota: "esto cambié, revísalo antes de ponerlo en el original".
- La **CI** es el revisor automático: revisa cada hoja antes de que nadie la lea, siempre, sin cansarse y sin saltarse pasos.
- Los **secretos** son las llaves del edificio: se guardan en una caja fuerte, nunca se pegan con cinta en una hoja del archivador.
- La **protección de ramas** es el candado del archivador original: nadie puede cerrar una hoja nueva sin pasar por el revisor.
- **Vercel** es el operador que, cada vez que el original cambia, toma una copia limpia de ahí y la publica. El original manda; la publicación solo obedece.

Con esa imagen en mente, el resto es bastante más fácil.

---

## 2. Repositorio, commit y rama

### Repositorio

Es el proyecto completo más su historial. Vive en GitHub (`AsterNodeLab/nexo-crm`) y cada persona tiene una copia local en su computadora. La copia local y la de GitHub se sincronizan con `push` (subir) y `pull` (bajar).

En este proyecto, la rama `main` es la que Vercel publica. Por eso `main` debe estar siempre en buen estado.

### Commit

Es una instantánea de los cambios, con autor, fecha y mensaje. No es lo mismo que "guardar": guardar sobrescribe el archivo; hacer commit crea un punto del historial al que se puede volver.

Un buen mensaje responde al *por qué*, no solo al *qué*:

```text
Añade material de la clase de GitHub

Explica repositorio, commit, rama, CI y el flujo con GitHub CLI
para que el equipo pueda contribuir sin romper main.
```

Un mal mensaje: `cambios`, `fix`, `asdf`.

### Rama

Es una línea de trabajo independiente. Partes de `main`, haces tus commits ahí y, cuando todo está listo, abres un PR para integrarla.

Nombres útiles en este curso:

```text
clase/supabase
clase/github
fix/widget-url
```

La convención `tipo/descripcion` hace que el historial se lea solo.

---

## 3. El flujo completo con GitHub CLI

GitHub CLI (`gh`) permite hacer casi todo desde la terminal, sin abrir el navegador para cada paso. Primero se comprueba que esté instalado y autenticado:

```bash
gh --version
gh auth status
```

Si `gh auth status` dice que no hay sesión:

```bash
gh auth login
```

### 3.1 Clonar el repositorio

```bash
gh repo clone AsterNodeLab/nexo-crm
cd nexo-crm
```

Si la carpeta ya existe, basta con entrar en ella (`cd nexo-crm`) y actualizar:

```bash
git switch main
git pull
```

### 3.2 Crear una rama de trabajo

```bash
git switch -c clase/supabase
```

`-c` significa *create*: crea la rama y cambia a ella en un solo paso. Equivale a `git checkout -b`, que es la sintaxis antigua que todavía se ve mucho.

### 3.3 Hacer cambios y revisarlos antes de subirlos

```bash
git status
git diff
```

`git status` responde "¿qué archivos cambié?". `git diff` responde "¿qué cambié exactamente?". Acostumbrarse a leer estos dos antes de subir evita la mayoría de los sustos, por ejemplo subir un `.env.local` con claves reales.

### 3.4 Preparar y confirmar

```bash
git add docs/clase-github.md
git commit -m "Añade material de la clase de GitHub"
```

Si se quiere incluir todos los archivos modificados, `git add .` funciona, pero conviene revisar antes con `git status` para no incluir archivos accidentales. Los archivos de `.gitignore` (`node_modules`, `.next`, `.env.local`) no entran aunque estén en la carpeta.

### 3.5 Subir la rama a GitHub

```bash
git push -u origin clase/supabase
```

`-u` deja configurada la rama remota, así que en los siguientes commits basta con `git push`.

### 3.6 Abrir el pull request

```bash
gh pr create --base main --head clase/supabase \
  --title "Añade material de la clase de GitHub" \
  --body "Documento de clase con analogía, comandos y ejercicio final."
```

`--base` es la rama de destino (`main`); `--head` es la rama con los cambios. GitHub rellena la plantilla `.github/PULL_REQUEST_TEMPLATE.md` cuando no se pasa `--body`.

Para verlo en el navegador:

```bash
gh pr view --web
```

### 3.7 Ver el resultado de la CI

```bash
gh pr checks
gh pr checks --watch
```

`--watch` espera a que terminen todas las comprobaciones y muestra el resultado de cada una. Si una falla, se corrige en la misma rama y se vuelve a subir:

```bash
git add .
git commit -m "Corrige el error de tipos detectado por CI"
git push
```

El PR se actualiza solo; no hace falta abrir otro.

### 3.8 Integrar el PR

Cuando las comprobaciones estén en verde y haya aprobación:

```bash
gh pr merge --squash
```

`--squash` junta todos los commits de la rama en uno solo en `main`. Así el historial de `main` queda limpio, con una entrada por cambio, sin los commits intermedios de "arreglo el typo".

Después se sincroniza la copia local:

```bash
git switch main
git pull
git branch -d clase/supabase
```

Borrar la rama local ya integrada es opcional; mantiene la lista de ramas ordenada.

---

## 4. Qué es la CI y por qué importa

**CI** son las siglas de *integración continua*: cada cambio que entra al repositorio se comprueba automáticamente y de forma inmediata.

En Nexo, la CI hace tres preguntas:

1. ¿Compilan los tipos? (`npm run typecheck`)
2. ¿Pasan las pruebas? (`npm test`)
3. ¿Compila la aplicación? (`npm run build`)

¿Por qué importa? Porque sin CI, el error se descubre cuando alguien intenta desplegar o, peor, cuando un alumno abre la app. Con CI, el error aparece en el PR, en el momento en que el cambio todavía es pequeño y fácil de corregir. Además, convierte una regla informal ("acuérdate de correr las pruebas") en una regla que no depende de la memoria de nadie.

La consecuencia práctica: **no se integra un PR con la CI en rojo**. Esa es la regla que protege `main`, y `main` es lo que Vercel publica.

---

## 5. GitHub Actions: workflow, job y step

GitHub Actions es la herramienta de GitHub que ejecuta la CI. Su configuración vive en archivos YAML dentro de `.github/workflows/`. En este repo está en `.github/workflows/ci.yml`.

La jerarquía es así:

| Nivel | Qué es | En la analogía |
|---|---|---|
| **Workflow** | Archivo completo: cuándo se ejecuta y qué hace | La orden de revisión pegada en la puerta |
| **Job** | Grupo de pasos que corren en una misma máquina | Un revisor sentado en una mesa |
| **Step** | Una acción concreta dentro del job | Cada comprobación que hace ese revisor |

Este proyecto tiene un workflow (`CI`), un job (`Verificar código`) y seis pasos: descargar el código, configurar Node, instalar dependencias, comprobar tipos, ejecutar pruebas y compilar.

Las partes clave del archivo:

```yaml
on:
  push:
    branches: [main]
  pull_request:
    branches: [main]
```

Eso significa: ejecutar al subir cambios a `main` y al abrir o actualizar un PR hacia `main`. Los PR de las ramas `clase/*` se comprueban antes de integrarse.

```yaml
permissions:
  contents: read
```

El workflow solo puede **leer** el código. No puede subir cambios, publicar paquetes ni desplegar. Es el principio de permiso mínimo: si el workflow se compromete, el daño posible es limitado.

```yaml
- name: Instalar dependencias
  run: npm ci
```

`npm ci` instala exactamente las versiones de `package-lock.json`. `npm install` puede recalcular el lockfile; por eso en CI se usa `npm ci`: reproducible y rápido. La caché de npm en `actions/setup-node` evita volver a descargar paquetes que ya se usaron.

Los pasos están separados con `run:` independientes a propósito: así el registro de GitHub muestra exactamente en qué punto falló algo. Si la compilación falla, se ve `Compilar la aplicación` en rojo y no hay que adivinar.

---

## 6. Secretos: nunca en el código

Un secreto es cualquier valor que da acceso: `DATABASE_URL`, `JWT_SECRET`, `INGEST_TOKEN`, `CRON_SECRET`, tokens de Telegram, Meta u OpenRouter, claves de S3.

Reglas para Nexo:

1. Los secretos **no se escriben en archivos del repositorio**. `.env.example` puede contener nombres y valores de ejemplo, nunca valores reales.
2. `.env.local` está en `.gitignore`: la copia local es privada y no debe subirse nunca. Antes de `git add .`, conviene mirar `git status`.
3. Los secretos de la aplicación se ponen en **Vercel**: Project → Settings → Environment Variables, o con `vercel env add NOMBRE`.
4. Si en algún momento un workflow de GitHub necesitara un secreto, se guarda en **Settings → Secrets and variables → Actions** y se lee como `${{ secrets.NOMBRE }}`. Nunca pegando el valor en el YAML.
5. El workflow actual de Nexo **no necesita secretos**: usa los valores por defecto de desarrollo de `src/lib/env.ts`, que están pensados para comprobar el código, no para exponerlo.
6. Si un secreto se sube por error, rotarlo es obligatorio. Borrar el commit no basta: el valor ya quedó en el historial y puede haber sido copiado.

Una frase para recordar: **el código es público dentro del equipo; las llaves viven en la caja fuerte**.

---

## 7. Protección de ramas

Proteger `main` significa poner reglas para que nadie, ni por accidente, escriba directamente ahí. Se configura en GitHub: **Settings → Branches → Add branch ruleset** (o *Branch protection rules* en repositorios clásicos).

Reglas recomendadas para `main`:

- Requerir un pull request antes de fusionar.
- Requerir que las comprobaciones de CI pasen antes de fusionar.
- Requerir aprobación de al menos una persona.
- No permitir `push` forzado ni borrado de la rama.
- Aplicar la regla también a los administradores, para que la regla no tenga excepciones cómodas.

Se puede consultar la configuración actual sin modificar nada:

```bash
gh api repos/AsterNodeLab/nexo-crm/branches/main/protection
```

Activar la protección es una decisión de administración del repo: conviene hacerlo cuando ya exista una persona que pueda desactivarla si algo se bloquea.

---

## 8. GitHub es la fuente de verdad; Vercel solo descarga

En Nexo nadie sube el código "a producción" copiando archivos por FTP. El flujo es:

```text
rama local → commit → push a GitHub → PR → CI en verde → merge en main
                                                            ↓
                                       Vercel detecta el cambio en main
                                       y descarga ese commit para publicarlo
```

GitHub guarda la versión correcta y completa del proyecto. Vercel es un consumidor: clona ese repositorio, ejecuta `npm run build` con las variables de entorno configuradas en Vercel y publica el resultado. `vercel.json` ajusta los detalles (región `iad1`, duración del cron y el cron diario a `/api/cron/tick`).

Esto explica dos cosas que a veces confunden:

- Cambiar un valor en Vercel (por ejemplo una variable de entorno) no cambia el código en GitHub.
- Hacer `push` a una rama `clase/*` no despliega nada: Vercel publica `main`. Si hace falta probar un despliegue sin integrar, se usa una URL de preview de Vercel, no un push a `main`.

Y cierra el círculo con la CI: si la CI falla, no se integra; si no se integra, Vercel no descarga nada nuevo. Por eso `main` suele estar desplegable.

---

## 9. Ejercicio final

**Objetivo:** practicar el flujo completo con una rama propia y ver la CI en acción.

1. **Actualizar la copia local.**

   ```bash
   cd nexo-crm
   git switch main
   git pull
   ```

2. **Crear la rama del ejercicio.**

   ```bash
   git switch -c clase/supabase
   ```

3. **Cambiar un archivo.** Añadir una línea al final de `docs/clase-github.md` con una conclusión personal, por ejemplo:

   ```text
   Nota del ejercicio: la CI avisa antes de que el error llegue a producción.
   ```

   No tocar `.env`, `.env.local` ni archivos con tokens. El cambio debe ser pequeño y comprobable.

4. **Comprobar y confirmar.**

   ```bash
   git status
   git diff
   git add docs/clase-github.md
   git commit -m "Añade conclusión del ejercicio de GitHub"
   ```

5. **Subir la rama y abrir el PR.**

   ```bash
   git push -u origin clase/supabase
   gh pr create --base main --head clase/supabase \
     --title "Ejercicio: rama clase/supabase" \
     --body "Cambio de prueba para ver la CI en un PR."
   ```

6. **Ver la CI.**

   ```bash
   gh pr checks --watch
   ```

   Anotar el nombre de cada comprobación y si pasó o falló. Las tres comprobaciones que deben aparecer en verde son `Comprobar tipos`, `Ejecutar pruebas` y `Compilar la aplicación` (además del job completo `Verificar código`).

7. **Cerrar el ciclo.** Pedir a otra persona que revise, integrar con `gh pr merge --squash` cuando todo esté en verde, y sincronizar:

   ```bash
   git switch main
   git pull
   ```

**Entregable:** la URL del PR y el resultado de `gh pr checks`. Como opcional, provocar un error de tipo a propósito en la rama, subirlo, ver la CI en rojo y corregirlo: es la mejor forma de entender para qué sirve.

---

## 10. Referencia rápida de comandos

```bash
gh auth status
gh repo clone AsterNodeLab/nexo-crm
git switch -c clase/supabase
git status
git diff
git add docs/clase-github.md
git commit -m "Mensaje que explica el por qué"
git push -u origin clase/supabase
gh pr create --base main --head clase/supabase --title "Título" --body "Descripción"
gh pr checks --watch
gh pr view --web
gh pr merge --squash
git switch main
git pull
```

Si algo no funciona, el orden de diagnóstico es siempre el mismo: `git status` para saber dónde se está, `gh pr checks` para saber qué dice la CI y `gh pr view --web` para ver el estado del PR en GitHub.
