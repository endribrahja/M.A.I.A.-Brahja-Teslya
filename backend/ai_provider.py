"""Bounded Chat Completions transport and connection verification."""
import asyncio
from contextlib import AsyncExitStack, aclosing
import json
from time import monotonic
from urllib.parse import urlsplit

import httpx
from anyio import CancelScope

from .assistant import config

MESSAGES = {
    'local': 'Analisi statistica locale · Capacità limitate',
    'missing_configuration': 'Completa la configurazione AI sul server e riavvia M.A.I.A.',
    'authentication_error': 'Il provider ha rifiutato le credenziali. Verifica la chiave e i permessi.',
    'rate_limited': 'Il provider ha raggiunto il limite di utilizzo. Verifica la quota o riprova più tardi.',
    'model_error': 'Il modello ha rifiutato la richiesta. Verifica identificativo e funzionalità configurati.',
    'unavailable': 'Il servizio AI è momentaneamente indisponibile. Puoi riprovare.',
    'invalid_response': 'La risposta del provider è incompleta o non valida. Puoi rigenerarla.',
    'unchecked': 'Connessione al modello da verificare.',
    'available': 'Modello generativo raggiungibile.',
    'local_model_available': 'Modello Ollama raggiungibile.',
}


class ProviderError(Exception):
    def __init__(self, state):
        self.state = state
        super().__init__(MESSAGES[state])


def configuration():
    mode, url, key, model = config()
    if mode == 'local':
        return 'local'
    try:
        target = urlsplit(url)
        valid = target.hostname and not (target.username or target.password or target.query or target.fragment)
        secure = target.scheme == 'https' or (mode == 'ollama' and target.scheme == 'http'
                                               and target.hostname in ('localhost', '127.0.0.1', '::1'))
    except ValueError:
        valid = secure = False
    return 'unchecked' if valid and secure and model and (key or mode == 'ollama') else 'missing_configuration'


async def _frames(response):
    buffer = bytearray()
    async for chunk in response.aiter_bytes():
        for part in _lines(chunk):
            buffer.extend(part)
            if len(buffer) > 256000:
                raise ProviderError('invalid_response')
            if buffer.endswith(b'\n'):
                yield bytes(buffer)
                buffer.clear()


def _lines(chunk):
    parts = chunk.split(b'\n')
    yield from (part + b'\n' for part in parts[:-1])
    if parts[-1]:
        yield parts[-1]


async def stream(messages, tools=(), *, tokens=1400, deadline=None, probe=False):
    if configuration() != 'unchecked':
        raise ProviderError('missing_configuration')
    mode, url, key, model = config()
    body = {'model': model, 'messages': messages, 'stream': True,
            ('max_completion_tokens' if mode == 'openai' else 'max_tokens'): tokens}
    if tools:
        body['tools'] = tools
    headers = {'Accept': 'text/event-stream'}
    if key:
        headers['Authorization'] = 'Bearer ' + key
    clock = asyncio.get_running_loop()
    deadline = deadline if deadline is not None else clock.time() + 55
    try:
        stack = AsyncExitStack()
        try:
            client = await stack.enter_async_context(httpx.AsyncClient(timeout=18, follow_redirects=False, trust_env=False))
            async with asyncio.timeout_at(deadline):
                response = await stack.enter_async_context(client.stream('POST', url+'/chat/completions',
                                                                          json=body, headers=headers))
            if response.status_code in (401, 403):
                raise ProviderError('authentication_error')
            if response.status_code == 429:
                raise ProviderError('rate_limited')
            if response.status_code in (400, 404, 422):
                raise ProviderError('model_error')
            if response.status_code != 200:
                raise ProviderError('unavailable')
            frames = _frames(response)
            finished = False
            while True:
                async with asyncio.timeout_at(deadline):
                    raw = await anext(frames, None)
                if raw is None:
                    if finished:
                        return
                    raise ProviderError('invalid_response')
                if not raw.startswith(b'data:'):
                    continue
                payload = raw[5:].strip()
                if payload == b'[DONE]':
                    if not finished:
                        raise ProviderError('invalid_response')
                    return
                event = json.loads(payload)
                if event.get('error'):
                    raise ProviderError('invalid_response')
                choices = event.get('choices') or []
                if not choices:
                    continue
                choice = choices[0]
                reason = choice.get('finish_reason')
                if reason == 'content_filter' or (reason == 'length' and not probe):
                    raise ProviderError('invalid_response')
                if reason:
                    finished = True
                yield choice.get('delta') or {}
        finally:
            with CancelScope(shield=True):
                await stack.aclose()
    except (httpx.HTTPError, TimeoutError):
        raise ProviderError('unavailable') from None
    except (ValueError, TypeError, AttributeError, IndexError):
        raise ProviderError('invalid_response') from None


_last_check = None


def status():
    mode, url, _, model = config()
    state = configuration()
    current = _last_check
    if state == 'unchecked' and current and current[0] == config() and monotonic() - current[1] < 60:
        state = current[2]
    external = mode in ('openai', 'compatible') or (mode == 'ollama' and
        state != 'missing_configuration' and urlsplit(url).hostname not in ('localhost','127.0.0.1','::1'))
    return {'state': state, 'message': MESSAGES[state], 'provider': mode, 'model': model or None,
            'external': external}


async def check():
    global _last_check
    current = config()
    mode = current[0]
    state = configuration()
    if state == 'unchecked':
        try:
            received = False
            async with aclosing(stream([{'role': 'user', 'content': 'Reply with OK.'}], tokens=96, probe=True,
                                       deadline=asyncio.get_running_loop().time()+20)) as events:
                async for delta in events:
                    received |= bool((delta.get('content') or '').strip())
            state = ('local_model_available' if mode == 'ollama' else 'available') if received else 'invalid_response'
        except ProviderError as error:
            state = error.state
        _last_check = (current, monotonic(), state)
    return status()
