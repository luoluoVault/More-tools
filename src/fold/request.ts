import { requestUrl } from "obsidian";
import type { ChatFn } from "./ai";

export const chatWithRequestUrl: ChatFn = async (config, system, user) => {
	const res = await requestUrl({
		url: config.baseUrl.replace(/\/+$/, "") + "/chat/completions",
		method: "POST",
		contentType: "application/json",
		headers: { Authorization: `Bearer ${config.apiKey}` },
		body: JSON.stringify({
			model: config.model,
			temperature: 0,
			response_format: { type: "json_object" },
			messages: [
				{ role: "system", content: system },
				{ role: "user", content: user },
			],
		}),
		throw: false,
	});
	if (res.status !== 200) {
		let msg: string | undefined;
		try {
			msg = (res.json as { error?: { message?: string } } | undefined)?.error?.message;
		} catch {
			// not a JSON error body
		}
		throw new Error(`${res.status}${msg ? " " + msg : ""}`);
	}
	return (res.json as { choices: { message: { content: string } }[] }).choices[0].message.content;
};
