#!/usr/bin/env node
// Minimal zero-dependency Telegram MCP server (stdio, newline-delimited JSON-RPC).
// Config via env: TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID. The token is never logged or returned.
import { createInterface } from 'node:readline';

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Fallback for GUI-launched apps that don't inherit the shell env: ./.env (KEY=VALUE lines, chmod 600).
try {
  const envFile = join(dirname(fileURLToPath(import.meta.url)), '.env');
  for (const line of readFileSync(envFile, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
  }
} catch {
  // no .env file; rely on the process environment
}

const TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const CHAT_ID = process.env.TELEGRAM_CHAT_ID;
const MAX_LEN = 4096;
const ICON_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAIAAAACACAYAAADDPmHLAAAAAXNSR0IArs4c6QAAADhlWElmTU0AKgAAAAgAAYdpAAQAAAABAAAAGgAAAAAAAqACAAQAAAABAAAAgKADAAQAAAABAAAAgAAAAABrRiZNAAASj0lEQVR4Ae1deZAU5RV/s9u7sxeXoiuieAEKioIKqFwaotGK8UCp0sqhiFUqpkjUEFOWZZFojAZjFOOZRCSmUiZ/aFmVROOFIqggohwiCgiii9zi3jt75fcbtndnZrtnuqe/vmb7VW3N7uxM9/e93+vveN97vxfrhEgBCbuzo7FDttR2yFcN7VLT0CFfN3XI/pZO+aalQw4kOqWlXSTR3imtHQc7XlIkUlock3ixyMDSmAyKF8kh8ZgMKS+SoZVFclRlsZzQv0iOrCiSWCxWQNoSiYXdAPYA3NX72uTDvW2y7ps2+ezbdmlscwejSk1kxIBiGTNIk3GDNTn9UE0Og5GEWUJnAImOTnl/d5ss29Uqb+9sla11XY+xTygc169IphxRIpOrS2T84ZqUFoVrhAiFAbQB9Hd3tclLXyXk9ZpWqW8L5qxVpcVk+tASueioUjm7WhMtBMYQaAPYXt8uz29NyAvbWmQv5vAwyWCsIS4/Ni4zjiuVYVVYXARUAmkAK3e3yqLPWmQphvhCkKmYImaNjMuEw0sC151AGcCSHQl5bEOzbDiAZXoByuiBxTJndJmcd2RpYHoXCAN4Bwu6heubsIovTOAz0R4zqFjmnlIu52Dh6Lf4agDb6trl/jVNBTPU2wWTU8Ptp5XLsf38WyP4YgDNcMI8tqFJFmOeD+iC3i6WeX8eGwe5BuuDOaPLpQzOKK/FcwNYgQXe/A8aZTs8dJH0aGAYPI7zz6iQiR4vFD0zALpeH1zXJM9ubunpdfRbLw38eHhcbh1TnnRN9/qnC294YgCba9tl3oqGpJvWhT4U3CVHwt28YGKlDO/v/trAdQN4+cuE3LmqQZr6xgJfmTGWA/t7zqyUC492d8vomgF04FTuD2ub5JlN0ZDvxCquHRGX204tlyKXTiFdMYAmLO3nrWyQJTsKw5PnBEAV3z3vyBJZMKFSyrllUCzKDWBfc4fctLxePu4jTh3FeJhe7mQ4j56YXIU4BbXHz0oNYBfO5mcvrfP9iNZUiyH/B4+e/zq1n1QrjEFQZgA1iL6Z9Va91CAaJxL3NDAUUUmLplUhUknNDkHJeMInPwLfPdBTr8wHjLqmzlWIYwPgnM9hP3ryVcBh7RrUNXW+HzGOTsWRAXC1zwWf32FZTpUQxu9T5zcuqxdi4ETyNgDu87nVi1b7TtTv7LvUPTEgFvlK3gZAJ0+0z89X7eq+RwyIRb6SlwHQvRt5+PJVufrvEQtiko/Y3gbyYOeq12sj334+2nbxOzw7eG56f9sHSLZGAB7p8lQvOthxEck8L01MiA0xsiO2DIDn+cy8iSSYGiA2xMiOWDYARvJEwRx2VOvPZ4kRsbIqlgyAMXwM44okHBogVsTMilgyAAZwRjF8VtQZjM8QK2JmRXIaAEO3Gb0bSbg0QMyIXS7JaQCM23fobczVhuj/LmiAmBG7XJLVAJixUyj5ebkUUYj/J3bEMJtkNQCma0USbg3kwtDUAJio2Vdy9fyGeHBZTCrAPuKGEENiaSamt2WWbiTuaeAUxPhdcVxcLgChxEDE+bXjRO81kF/ctapROQEGsTTLSDY0AObnF2qKtnuQ5r5yv5KYXDysVK4EacRJA9NVX4yw7++BWYTEVbfjiFelEEtiasRPkN6KrruSnCESdRoYd2ixzDw+ngQ4VwLohUeVyN2rY8pHAWJqyQBIyxKt/J2DT7q5S4/h0x6X422keJFXqLoCBlBrzZNntaXElNhm0tX0GgHIyRNJ/hqYCKawmQCdZFH5MoY1Zt+55d04YvtzJJ6mSpoBkI2LhEyR2NMAV/EkhLri2FI52iEhFGP8diqK+M3sBbH96cllaexlaQZAKrawsXFldtKrv7l/ngyGDy7opg0pSVOqkzZwwaZ28O9pDbElxlPQXl3SDIA8fJFk18AQJGbMwJM+A0/8Efhdtazb7xLNaVdDibGhAZCBkySMkfTWAHMyz0WCJhd0k0AA6VamLu+81mUDIMaJMzq71yfdIwDpV4PKwNkbEm/eGVZVhHk9jvm9VA4tU/+0G/Vi3f7cJ3hG37P6HjEm1pMwfVG6DYDcu5GANRw4nz/0oLPGaN/spo6Y6UOmc7eFWPcyABIv92UZDjp4bt9+gL37AFpBntKCSJx/ICzrza9b5QI4dX44vMzyldaC9dwLIda3n3bwTskRgJTrfTG9i6HUpGAh8KeB+t2pvIIF1gIkafAphtdXZp9oHXze26vDN2JNzEl1n+w1+fb7kpCy9Uq4Zi8G+JVEyqEwGvd3HzXKyj0H9ci6AgvPqZKzbFK+ub0ATO0mMefZQ9IAWGyh0IVU7t/HQcxM7NtHoeCDCjmQ6JBHP26W57a0iD5zkyX8iSlVMirjsMfK/da7vABMbQMx7zYAVtooVBmLgxhu3y6Etavi2OHR7b8+b5FH1jfLt609bhvuGv4M8Flixq58gfi92pRr2f2+3c/rmGussVNoyR4DUg5iTrBxEGNFie/hWJXD/WbUJEoVpxw+Xg7/bDcxJ/YaFyxu1dhJVZAXv088TEvO7d+F04ZFoFQKC1A9gAXeqwbOMjqHHjq7ClE9+d/T7f1/pi6IObHXWF0rzMI59zIexLhUmaMRjpO/bGxGAYtmwZTfSxjgcc+ZFVLisDyM1yMAO0LsNVp22ITP2eQjDh67qjyIydTDv7cnkHvfKLube+b51M+QxPEXIHF0WkqObviNPuRcEnuNdfXCIqzjdzmedB7E8FDGLfkYi+J7Mc9/tM/84ZgH4K8daW+fb9beT3ECqNcwNPuMG+8T++QawI2Lq7omp/JzcXxJZ80kPPVuHsTsBeHVwwiFf2FbwvRIltP8b8dXJmP7VPXRj+GfbWdBTe0bVNIMopA/n1Gzl+EgZrDLBzGtGIL/Dvft48ina8iyI67A7u5hOHhUl3rxegGo481qqhrLqXopZVBis8nIyhKu5yOUivv2CVjRO51brfRrKXz2961plC/qs+uBpWRJ1XqyIidSatvcjgFIvVfq78ReYy1dL4R785+hUBIXcL9enZ5qzrq8BP0SHMQMdHAQY6cfW+F4IfDLdmZ55LsueDRGo6fg4MkMqLRzP7PP1mJrsS2H8Zl91+n7xF5jIWW3hUWXF5/bL1l8+Y73D8a8cyRghU365McqOIix2od6eNs41HPIZwJlLhmFcwM++W5NQ+t9JNUm9ppdTplcCjP6P598GgGlAVq/a1xF0i9fpeAgxuh+Ru+RS4+Lu4ewyOPcZ0XOQoTvQjh4VBwYmd3PrwUg20PsNS+2Hw0pPu6HoVCvZTUOPui+tZPtdBHO8u8FR3++od1W++jXApDtI/ZqjsVy9JZPXXV5DHF17pY/yWwGCZVJovgfmxx6LNzEen5eLEL9WgDqutK48nZ7I8BTrpvfaUA+XLNcAtfpd+Crdxo/r3fA6JVROXTd0oVrl9LuFkxX15+kxsFj1LbU93bAE7fP4nSU+j1VvxN7jYcmLdgHeyEb4fHaeKBJfo+ncgRO6WgIzKBRubV6FVE5vL7d2Do6nO6GT//SY+JeqCJ5D68igMw6ROy1OFbjdT6EA24C4yh/nsRTyunhvCGlSWMYj/1/PgcrPN68D/P8iq6oHLNOG73P0LA/nlWVFi9v9DnV7/m5AGRfiL3GJMa9Jocdqjtsdr1dTZ3yHAIs+MPInalDNIwOpTIFocu5dgqMyvkTonL+mRKVY3Yfo/fZ/8exzTv1EE+WQ2lNWOthBFDajbv+YN+1QckiRNm9YEZfdus9xq3/98vW5A93iROwFZsOY2DlrMNTauUwKoegE/zUqBw77eLWlBE8fhRvZvs/8TkSi9hrdHEGVbh7XI5cNv785kMRsmpMhyEcg2rb5MHLjMqx048TUZ3zSTz5jIz1QzZhyrK7QFXdTmKv8Yg1LEKvmQrPGdcZj+BQh4wdfomf+3+9z8S+aCj83H1JyMnzFJ58P8Gnvv3e/7MNxF7LJ4KVXw6jXH1CXO4Y614ZVjs68XsByLYSe40ncX1B5oIY4YZR6ewYfvWbcYZbsAX2W4i9xpUwM1myBUL43VAn96d5zz+jIhlc4uQ6Kr+7Aat/v/ddxJzYI8IqJiOwIi5E4Q534TmVgQKfeg7C8E/MiX1y/B/jQpSL3wY1ACt81tk1I0j0s31BWADqmCcNYNxg771gbgPANO+g9stvFzB1r+smaQCnexiR4zbw+vX7w80ZRNmDyOOdcH37LTrmSQOgN4ylyQtJOAUEUYIw/BNr3QPajToPXgpJgjoCBGEBmIp1twFMri4wA4hGANPnORXrbgMYj1M3HsUWivT3KLzcjr6Yju0lCYRR24gxsdal2wAY/MjonEKRIE4B5Obxm4ovk8O42wAIPOP0C0WCuAjUWTn81HEmxmkGcDaIDphvXwhidQT45EBbshi2F6vztVmyjb3QObElxqmSZgDkqifrddiF03+cUZ45ZD1oWa97qz5Jz/ajJXXyDCKJOU+7JX6PAMSWGKdKmgHwHzOQfx92sfL0rwFN2uyl9d3ETEwTI8ffnOUN4kbCLLNwyAPgpxhh28sAmAA5NeQ+gVzz/wfIFLr+7TrDBRkra8x4tVZW7VEbKv0JwKeR+SXE1Ci5tZcBsIGzRoZ7Gsg2ArCy9g0APxsxFilhZmFqYNwhcwpViBdrjGztNMPU0ABIkkw2zbCKmQ+AVTRvWlZvKRiT5/WPotwapwnSqjoVP2MAiaUZ8bWhAbCzc0Z7kx7lVLFG3+9v4AUkEcTNy+ttp8GR/vVyTAlOybT9PAHMhqWpAfAcfQzCsMMomVPAGzUJmftOvSHNm5X+kUbnRowcZAwjnYxdYfIKS7r7IcQwW0yEqQGwsXORKBlGIRuJLv9DruAt7zVISoa6/i/br0+j9t5P3qyTGpvUen4O/7kwzGoAJEMK446gAj6AzxF0SU6AWwG+ytU3T/OueK1OSA1vVfxaABK7XIRWMTg+so5p28Clc+krtUqVaFVxQf/cVaC3+SV4BHI5nWa9VddNJe9Vn3iu9+IF/XOmvWUdAdhY5s1dE/JtoVtKZzLr1W/UodiGuYOHJBVkKPFaiJmVnMecBsCGzxldLuTti6S3Bj5Fjt/M12rlxS+MC24+gIWjyimodwt6v0OsiJkVyTkF6BehA+U67IkjMdcA4+yuPB4FKVAsog4rfzKRvWLALm5+BTX/eXpqlUy0WK3EsgGwaSRgeBadiiS4GiC/0a/GVlhuoK1x/VYUHh5ZoEkkljUW4A8SG2JkR2wZADllFkysFFKqRBIsDRATYmO3UIYtA2CXh4Pc6Z4zK4PV+6g1SUyIjV2xbQC8AWvtsVhCJMHQwLXY8hGTfCQvA+CNbkPBBPL2ROKvBojBbTbn/dQW520ALNywAFSqrJYViT8aoO6JgZMiGnkbALvMOnyPT6oquLQyf+C0d1emd5HF3GktREcGwCazrDrTsId2sYHb60b06Xw0QF1T54ckKf7yuULPdxwbAC9VjeTSRdOqIiPo0atrvxF86po6VyG2PIG5bsiDj9lLeTjiT/BDrvaF/f8c9vnkqwKf+lBjRl2aZcMWT+sXLQxdsDQu+P6GqisqwWczlY4Aer+bcPw1b2WDLNmhNrRav35fe+VWj6t9pws+I725YgC8EcOpWazhmU3R4ZGR4q2+R4cbfS5OtnrZ7uWaAeg3fRnVOu5c1WApFFv/TvSKLTbcK3S55+vhs6pD1w2ADdmM+Lx5KxoKrky9VSXb/RxP9Xiwk49v3+69PDEANoq5cQ+ua4riCXIgxPN8HunaPdXLcVnTf3tmAHoLGFk0/4NG3+Lk9XYE7ZVhXGQ0tRrJo6r9nhsAG96M0YB5d4sRZ+91vJwqxam6DqN3GcDJGL4yCyntqu6rX8cXA9BvzpDz+9c0CTNy+6Iwbp/l6axE77qlH18NQO8UkzYXorag31W09Pa4/cp0LWbs5EracLsdvH4gDEDv6JIdCUwNzbYqfOrfDcMrs3SZqJktV8/rfgTKAPTOr8RCcRHWB4UyNXCoZ36+WYq23m8/XgNpALoitte3y/NbEyj63CJ7faywqbfHzisJmcjJQ1oWI2YOO9dy87OBNgC9421IyX4XlcNeQkLm60i08JtrT29X5itJGMnDRyo2snFlEjJlfj4If4fCAFIVlYAxvL+7TZZh4UjSBr+PnnlES+5d0q+SgdPtauOpulDxe+gMILPTpG9ZDcavD5GASRo2lpDNxv+T+X07f1eAYo9uWhZbIN8+U8F01m071wnSZ0NvAJnKZLY7C0dvqe2Qr0DkUANmDv5Nlg/Svx3AawuSeemabu2KW2EVbbpeWUuX5VRZUZNFFVlXj6XVWF2LBZZYY8eLkvKZfXLz7/8DLNQbNsaMrjIAAAAASUVORK5CYII=';
const ICON = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCA2NCA2NCI+PGNpcmNsZSBjeD0iMzIiIGN5PSIzMiIgcj0iMzIiIGZpbGw9IiMyQUFCRUUiLz48cGF0aCBmaWxsPSIjZmZmIiBkPSJNMTQgMzEuNWwzNC0xMy40YzEuNi0uNiAzIC40IDIuNSAyLjZsLTUuOCAyNy4zYy0uNCAxLjktMS42IDIuNC0zLjIgMS41bC04LjgtNi41LTQuMiA0LjFjLS41LjUtLjkuOS0xLjguOWwuNi05IDE2LjMtMTQuN2MuNy0uNi0uMi0xLTEuMS0uNEwyMi43IDM1LjRsLTguNy0yLjdjLTEuOS0uNi0xLjktMS45LjQtMi44eiIvPjwvc3ZnPg==';

const TOOLS = [
  {
    name: 'send_message',
    description:
      'Send a plain-text notification to the owner\'s Telegram chat (fixed chat from TELEGRAM_CHAT_ID). ' +
      'Keep it a short summary with links; do not include full message bodies or secrets.',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'Message text (truncated at 4096 chars).' },
        silent: { type: 'boolean', description: 'Send without notification sound.' },
      },
      required: ['text'],
      additionalProperties: false,
    },
  },
];

const send = (msg) => process.stdout.write(JSON.stringify(msg) + '\n');
const reply = (id, result) => send({ jsonrpc: '2.0', id, result });
const fail = (id, code, message) => send({ jsonrpc: '2.0', id, error: { code, message } });
const toolText = (text, isError = false) => ({ content: [{ type: 'text', text }], isError });

async function sendMessage({ text, silent }) {
  if (!TOKEN || !CHAT_ID) {
    return toolText('TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID are not set in the environment.', true);
  }
  if (typeof text !== 'string' || !text.trim()) return toolText('text is required.', true);
  const body = {
    chat_id: CHAT_ID,
    text: text.length > MAX_LEN ? text.slice(0, MAX_LEN - 1) + '…' : text,
    disable_web_page_preview: true,
    disable_notification: Boolean(silent),
  };
  try {
    const res = await fetch(`https://api.telegram.org/bot${TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      return toolText(`Telegram error ${res.status}: ${data.description ?? 'unknown'}`, true);
    }
    return toolText(`Sent (message_id ${data.result.message_id}).`);
  } catch (err) {
    return toolText(`Request failed: ${err.message}`, true);
  }
}

async function handle(msg) {
  const { id, method, params } = msg;
  switch (method) {
    case 'initialize':
      return reply(id, {
        protocolVersion: params?.protocolVersion ?? '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: {
          name: 'telegram',
          title: 'Telegram',
          version: '1.0.0',
          icons: [
            { src: ICON_PNG, mimeType: 'image/png', sizes: ['128x128'] },
            { src: ICON, mimeType: 'image/svg+xml', sizes: ['any'] },
          ],
        },
      });
    case 'ping':
      return reply(id, {});
    case 'tools/list':
      return reply(id, { tools: TOOLS });
    case 'tools/call':
      if (params?.name !== 'send_message') return fail(id, -32602, `Unknown tool: ${params?.name}`);
      return reply(id, await sendMessage(params.arguments ?? {}));
    default:
      if (id !== undefined) fail(id, -32601, `Method not found: ${method}`);
  }
}

createInterface({ input: process.stdin }).on('line', (line) => {
  if (!line.trim()) return;
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return;
  }
  handle(msg).catch((err) => msg.id !== undefined && fail(msg.id, -32603, err.message));
});
