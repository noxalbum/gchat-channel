import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { GoogleAuth } from "google-auth-library";
import { createServer } from "node:http";

const CREDS_PATH = "/home/team-pm/.loge/.google-creds.json";
const HTTP_PORT = 6000;

// 마지막으로 수신한 DM의 space. reply에서 spaceName 생략 시 여기로 보낸다.
let activeSpaceName: string | null = null;

const auth = new GoogleAuth({
  keyFile: CREDS_PATH,
  scopes: ["https://www.googleapis.com/auth/chat.bot"],
});

async function postToChat(spaceName: string, text: string): Promise<void> {
  const client = await auth.getClient();
  const token = await client.getAccessToken();
  const res = await fetch(
    `https://chat.googleapis.com/v1/${spaceName}/messages`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ text }),
    },
  );
  if (!res.ok) {
    console.error("[gchat-channel] reply failed:", res.status, await res.text());
  }
}

const server = new Server(
  { name: "gchat-channel", version: "0.1.0" },
  {
    capabilities: {
      tools: {},
      // Claude Code channel capability. 실제 키 이름이 다르면 수정.
      "claude/channel": { source: "gchat" },
    },
  },
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: "reply",
      description:
        "Send a text reply to the current Google Chat DM. If spaceName is omitted, the most recently received DM space is used.",
      inputSchema: {
        type: "object",
        properties: {
          text: { type: "string" },
          spaceName: { type: "string" },
        },
        required: ["text"],
      },
    },
  ],
}));

server.setRequestHandler(CallToolRequestSchema, async (req) => {
  if (req.params.name !== "reply") {
    throw new Error(`unknown tool: ${req.params.name}`);
  }
  const { text, spaceName } = req.params.arguments as {
    text: string;
    spaceName?: string;
  };
  const target = spaceName ?? activeSpaceName;
  if (!target) {
    return {
      content: [{ type: "text", text: "no active space; spaceName required" }],
      isError: true,
    };
  }
  await postToChat(target, text);
  return { content: [{ type: "text", text: "sent" }] };
});

async function emitChannelEvent(params: {
  text: string;
  sender: string;
  space: string;
}): Promise<void> {
  // Claude Code channel runtime이 이 메서드명으로 구독하는지 배포 전 확인 필요.
  await server.notification({
    method: "notifications/claude/channel",
    params: {
      source: "gchat",
      event: "message",
      data: {
        text: params.text,
        sender: params.sender,
        space: params.space,
      },
    },
  });
}

// Flask bot.py가 DM 이벤트를 포워딩하는 엔드포인트.
createServer((req, res) => {
  if (req.method !== "POST" || req.url !== "/event") {
    res.writeHead(404);
    res.end();
    return;
  }
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", async () => {
    try {
      const event = JSON.parse(body);
      const msg = event?.chat?.messagePayload?.message;
      const space = event?.chat?.messagePayload?.space;
      const text: string | undefined = msg?.text;
      const sender: string | undefined = msg?.sender?.name;
      const spaceName: string | undefined = space?.name;
      if (!text || !sender || !spaceName) {
        console.error("[gchat-channel] missing fields:", { text, sender, spaceName });
        res.writeHead(400);
        res.end();
        return;
      }
      activeSpaceName = spaceName;
      await emitChannelEvent({ text, sender, space: spaceName });
      res.writeHead(204);
      res.end();
    } catch (e) {
      console.error("[gchat-channel] /event error:", e);
      res.writeHead(500);
      res.end();
    }
  });
}).listen(HTTP_PORT, "127.0.0.1", () => {
  console.error(`[gchat-channel] listening on 127.0.0.1:${HTTP_PORT}`);
});

await server.connect(new StdioServerTransport());
