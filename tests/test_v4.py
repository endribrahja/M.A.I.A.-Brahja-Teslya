import json
import time
from datetime import date, timedelta

from fastapi.testclient import TestClient
from sqlalchemy import select

from backend import chat
from backend.db import Meter, Session, TwinEvent
from backend.main import app
from backend.simulator import latest
from .test_maia import signup


def home_path(client):
    return '/api/homes/' + str(client.get('/api/homes').json()[0]['id'])


def test_appliance_writes_reading_and_isolates_home(monkeypatch):
    with TestClient(app) as owner, TestClient(app) as guest:
        signup(owner)
        signup(guest)
        path = home_path(owner)
        water = next(m for m in owner.get('/api/meters').json() if m['kind']=='water')
        monkeypatch.setattr(time, 'time', lambda real=time.time: real()+3)
        assert guest.get(path+'/twin').status_code == 404
        assert guest.post(path+'/twin', json={'action':'shower'}).status_code == 404
        assert owner.get(path+'/twin').json()['rooms'] == {}
        result=owner.post(path+'/twin', json={'action':'shower'})
        assert result.status_code == 200
        event=result.json()['events'][0]
        assert event['room']=='bathroom' and event['volume']==.072
        assert result.json()['flow']['water']==.009
        assert owner.get('/api/meters/'+str(water['id'])).json()['last']==round(water['last']+.072,3)
        with Session() as db:
            reading=latest(db,db.get(Meter,water['id']))
            assert db.scalar(select(TwinEvent).where(TwinEvent.reading_id==reading.id)).units==72


def test_conversation_tools_stream_crud_and_report(monkeypatch):
    monkeypatch.setenv('MAIA_AI_PROVIDER','openai')
    monkeypatch.setenv('MAIA_AI_MODEL','integration-fixture')
    monkeypatch.setenv('MAIA_AI_API_KEY','fixture-only')
    rounds=[]
    async def fake_provider(messages, allow_tools, deadline):
        rounds.append(messages.copy())
        if len(rounds)==1:
            yield {'tool_calls':[{'index':0,'id':'call_1','function':{'name':'focus_home_view','arguments':'{"target":'}}]}
            yield {'tool_calls':[{'index':0,'function':{'arguments':'"bathroom"}'}},
                                  {'index':1,'id':'call_2','function':{'name':'get_room_consumption','arguments':'{}'}}]}
        else:
            yield {'content':'Ecco '}
            yield {'content':'il bagno.'}
    monkeypatch.setattr(chat,'provider_stream',fake_provider)
    with TestClient(app) as owner, TestClient(app) as guest:
        signup(owner)
        signup(guest)
        path=home_path(owner)
        collection=path+'/conversations'
        conversation=owner.post(collection,json={}).json()
        item=collection+'/'+str(conversation['id'])
        assert guest.get(item).status_code==404
        assert guest.post(item+'/generate',json={'question':'test'}).status_code==404
        response=owner.post(item+'/generate',json={'question':'Mostra il bagno'})
        assert response.status_code==200
        events=[json.loads(line) for line in response.text.splitlines()]
        assert {'type':'view','value':'bathroom'} in events
        assert events[-1]=={'type':'done','value':True}
        assert json.loads(rounds[1][-1]['content'])['rooms']=={}
        assert owner.get(item).json()['messages'][-1]['content']=='Ecco il bagno.'
        assert owner.post(item+'/generate',json={'regenerate':True}).status_code==200
        assert len(owner.get(item).json()['messages'])==2
        assert owner.patch(item,json={'title':'Prova'}).json()['title']=='Prova'
        assert owner.delete(item).status_code==200
        assert owner.get(item).status_code==404
        report=owner.get(path+'/report.pdf',params={'start':str(date.today()-timedelta(days=7)), 'end':str(date.today()-timedelta(days=1))})
        assert report.status_code==200 and report.content.startswith(b'%PDF')
        assert guest.get(path+'/report.pdf').status_code==404


def test_forecast_holdout_is_chronological():
    from backend.forecast import forecast
    today=date(2026,10,1)
    samples=[(today-timedelta(days=400-i),1+i%7/10) for i in range(400)]
    predictions, results=forecast(samples,today,'gas')
    assert len(predictions)==30 and results['samples']==14
    assert results['train_end']<results['test_start']<=results['test_end']<predictions[0]['date']
    assert all(row['low']<=row['value']<=row['high'] for row in predictions)
    assert forecast(samples[:3],today,'water')==([], {})


def test_rolling_meter_window_keeps_ownership_and_bounds():
    from datetime import datetime
    from zoneinfo import ZoneInfo

    tz = ZoneInfo('Europe/Rome')
    with TestClient(app) as owner, TestClient(app) as guest:
        signup(owner)
        signup(guest)
        meter = owner.get('/api/meters').json()[0]
        path = f"/api/meters/{meter['id']}/readings"
        end = int(time.time())
        date_label = datetime.fromtimestamp(end, tz).date().isoformat()
        params = {'start': date_label, 'end': date_label, 'rolling_end': end}
        result = owner.get(path, params=params)
        assert result.status_code == 200
        data = result.json()
        assert data['rows']
        assert all(end - 86400 < row['ts'] <= end for row in data['rows'])
        assert data['days'][-1]['date'] == date_label
        assert guest.get(path, params=params).status_code == 404
        assert owner.get(path, params={**params, 'rolling_end': end + 301}).status_code == 422


def test_provider_truncation_keeps_question_and_regeneration_saves_artifacts(monkeypatch):
    from backend.ai_provider import ProviderError

    monkeypatch.setenv('MAIA_AI_PROVIDER', 'openai')
    monkeypatch.setenv('MAIA_AI_MODEL', 'integration-fixture')
    monkeypatch.setenv('MAIA_AI_API_KEY', 'fixture-only')
    question = 'Mostra il bagno. ' + 'x' * 1700

    async def broken(messages, allow_tools, deadline):
        assert messages[-1]['content'] == question
        yield {'content': 'Risposta parziale'}
        raise ProviderError('invalid_response')

    monkeypatch.setattr(chat, 'provider_stream', broken)
    with TestClient(app) as client:
        signup(client)
        collection = home_path(client) + '/conversations'
        conversation = client.post(collection, json={}).json()
        item = collection + '/' + str(conversation['id'])
        response = client.post(item+'/generate', json={'question': question})
        events = [json.loads(line) for line in response.text.splitlines()]
        assert response.headers['x-request-id']
        assert [event['type'] for event in events] == ['mode', 'text', 'error']
        assert client.get(item).json()['messages'] == [{'role': 'user', 'content': question, 'artifacts': []}]

        async def recovery(messages, allow_tools, deadline):
            if messages[-1]['role'] == 'tool':
                yield {'content': 'Apri la vista del bagno.'}
            else:
                yield {'tool_calls': [{'index': 0, 'id': 'view1', 'function': {
                    'name': 'focus_home_view', 'arguments': '{"target":"bathroom"}'}}]}

        monkeypatch.setattr(chat, 'provider_stream', recovery)
        retry = client.post(item+'/generate', json={'regenerate': True})
        assert retry.headers['x-request-id'] != response.headers['x-request-id']
        assert json.loads(retry.text.splitlines()[-1])['type'] == 'done'
        messages = client.get(item).json()['messages']
        assert len(messages) == 2 and messages[-1]['artifacts'] == [{'type': 'view', 'value': 'bathroom'}]
        assert client.delete(item).json()['ok']


def test_ai_health_requires_session_and_verifies_actual_stream(monkeypatch):
    import httpx
    from backend import ai_provider

    monkeypatch.setenv('MAIA_AI_PROVIDER', 'ollama')
    monkeypatch.setenv('MAIA_AI_MODEL', 'fixture-model')
    monkeypatch.setattr(ai_provider, '_last_check', None)
    status = 200
    output = 'data: {"choices":[{"delta":{"content":"OK"},"finish_reason":null}]}\n\n'
    end = 'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n'

    def provider(request):
        assert request.url.path == '/v1/chat/completions'
        payload = json.loads(request.content)
        assert payload['messages'] == [{'role': 'user', 'content': 'Reply with OK.'}]
        return httpx.Response(status, content=output+end)

    original = httpx.AsyncClient
    monkeypatch.setattr(httpx, 'AsyncClient', lambda **kwargs: original(
        transport=httpx.MockTransport(provider), **kwargs))
    with TestClient(app) as client:
        assert client.post('/api/ai/check', json={}).status_code == 401
        signup(client)
        assert client.get('/api/ai/status').json()['state'] == 'unchecked'
        assert client.post('/api/ai/check', json={}).json()['state'] == 'local_model_available'
        assert client.get('/api/ai/status').json()['state'] == 'local_model_available'
        end = ''
        assert client.post('/api/ai/check', json={}).json()['state'] == 'invalid_response'
        status = 401
        assert client.post('/api/ai/check', json={}).json()['state'] == 'authentication_error'
        status = 429
        assert client.post('/api/ai/check', json={}).json()['state'] == 'rate_limited'
        monkeypatch.delenv('MAIA_AI_MODEL')
        assert client.get('/api/ai/status').json()['state'] == 'missing_configuration'


def test_ai_comparison_includes_previous_year():
    from datetime import datetime
    from backend.advanced import TZ

    now = datetime.now(TZ).date()
    recent = now - timedelta(days=5)
    past = now - timedelta(days=370)
    payload = {'water': {'days': [{'date': str(recent), 'value': 2}, {'date': str(past), 'value': 1}]}}
    result = chat.run_tool('compare_periods', {
        'utility': 'water', 'start': recent, 'end': recent,
        'other_start': past, 'other_end': past,
    }, None, None, payload)
    assert result['other']['total'] == 1
    assert result['mean_change_percent'] == 100


def test_provider_socket_closes_when_generation_is_cancelled(monkeypatch):
    import asyncio
    import httpx
    from backend import ai_provider

    monkeypatch.setenv('MAIA_AI_PROVIDER', 'ollama')
    monkeypatch.setenv('MAIA_AI_MODEL', 'cancellation-test')

    async def verify():
        reading = asyncio.Event()
        closed = asyncio.Event()

        class SlowStream(httpx.AsyncByteStream):
            async def __aiter__(self):
                yield b'data: {"choices":[{"delta":{"content":"partial"}}]}\n\n'
                reading.set()
                await asyncio.Future()

            async def aclose(self):
                await asyncio.sleep(0)
                closed.set()

        transport = httpx.MockTransport(lambda request: httpx.Response(200, stream=SlowStream()))
        client = httpx.AsyncClient
        monkeypatch.setattr(httpx, 'AsyncClient', lambda **kwargs: client(transport=transport, **kwargs))

        async def consume():
            async for _ in ai_provider.stream([{'role': 'user', 'content': 'Fixture'}]):
                pass

        task = asyncio.create_task(consume())
        await asyncio.wait_for(reading.wait(), timeout=2)
        task.cancel()
        try:
            await asyncio.wait_for(task, timeout=2)
        except asyncio.CancelledError:
            pass
        assert closed.is_set()

    asyncio.run(verify())
