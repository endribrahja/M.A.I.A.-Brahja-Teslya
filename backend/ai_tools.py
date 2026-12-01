"""Read-only, schema-validated tools for the already authorized active home."""
from datetime import date, datetime, timedelta
import time
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import func, select

from .advanced import TZ
from .db import Home, Meter, Notice, Reading, TwinEvent
from .simulator import latest
from .twin import APPLIANCES, snapshot

ROOMS = ['entry','living','kitchen','dining','bathroom','primary','bedroom','laundry','utility','garage','garden','hall']
VIEWS = ['water', 'gas', 'anomalies', 'reset', 'water-system', 'gas-system', *ROOMS]

class Input(BaseModel):
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)


class Period(Input):
    start: date
    end: date


class History(Period):
    utility: Literal['water','gas']


class Comparison(History):
    other_start: date
    other_end: date


class Forecast(Input):
    utility: Literal['water','gas']
    days: Literal[7,30]


class Savings(Input):
    utility: Literal['water','gas']
    reduction_percent: float = Field(ge=0, le=100, allow_inf_nan=False)


class SceneAction(Input):
    target: str


class DeviceQuery(Input):
    device: Literal['shower','washer','dishwasher','heating','stove','tap','open_tap']


class Navigation(Input):
    page: Literal['home','house','water','gas','meters','history','bell']


def tool(name, description, model=Input):
    schema = model.model_json_schema()
    return {'type':'function','function':{'name':name,'description':description,'parameters':schema}}


TOOLS = [
    tool('get_consumption_history', 'Consumi giornalieri inclusivi e totale per un intervallo fino a 366 giorni.', History),
    tool('compare_periods', 'Confronta il volume medio per giorno osservato e la copertura di due periodi.', Comparison),
    tool('get_cost_estimate', 'Costo variabile stimato per un’utenza in un intervallo.', History),
    tool('get_saving_goals', 'Obiettivi mensili e consumo registrato.'),
    tool('get_notifications', 'Ultime notifiche e stato di lettura.'),
    tool('get_forecast', 'Previsione e fascia indicativa a 7 o 30 giorni.', Forecast),
    tool('get_monthly_budget', 'Tariffe, obiettivi, costi e confronti mensili e a 30 giorni.'),
    tool('get_anomalies', 'Ultime segnalazioni informative della casa attiva.'),
    tool('get_meter_status', 'Stato dei contatori e ultima lettura.'),
    tool('get_room_consumption', 'Volumi attribuiti agli eventi del simulatore per stanza negli ultimi 30 giorni.'),
    tool('get_home_details', 'Profilo sintetico della casa attiva e numero di abitazioni dell’account, senza nomi o indirizzi.'),
    tool('get_device_details', 'Tipo di utenza, posizione e ultimo ciclo simulato del dispositivo negli ultimi 30 giorni.', DeviceQuery),
    tool('calculate_savings', 'Simula la riduzione percentuale sul volume e costo del mese osservato.', Savings),
    tool('generate_report', 'Prepara il download del report PDF per l’intervallo richiesto.', Period),
    tool('navigate_to_page', 'Proponi un collegamento a una pagina di M.A.I.A. richiesta esplicitamente.', Navigation),
    tool('focus_home_view', 'Mostra stanza, contatore, impianto, anomalie o vista iniziale sulla casa virtuale.', SceneAction),
]
TOOLS[-1]['function']['parameters']['properties']['target']['enum'] = VIEWS


def range_check(start, end):
    today=datetime.now(TZ).date()
    if not today-timedelta(days=731)<=start<=end<=today or (end-start).days>365:
        raise ValueError('Intervallo non valido')


def run_tool(name, args, db, home, data):
    if name == 'generate_report':
        query=Period.model_validate(args)
        range_check(query.start,query.end)
        return {'period':[str(query.start),str(query.end)],'format':'pdf','source':'simulatore'}
    if name == 'compare_periods':
        query=Comparison.model_validate(args)
        first=run_tool('get_consumption_history',{'utility':query.utility,'start':query.start,'end':query.end},db,home,data)
        other=run_tool('get_consumption_history',{'utility':query.utility,'start':query.other_start,'end':query.other_end},db,home,data)
        def mean(row):
            return row['total']/row['observed'] if row['observed'] else None
        a,b=mean(first),mean(other)
        return {'first':{k:v for k,v in first.items() if k!='recent_days'},
                'other':{k:v for k,v in other.items() if k!='recent_days'},
                'mean_change_percent':round((a/b-1)*100,2) if a is not None and b else None}
    if name in ('get_consumption_history','get_cost_estimate'):
        query = History.model_validate(args)
        range_check(query.start,query.end)
        all_rows = {row['date']:row['value'] for row in data[query.utility]['days']}
        rows = [{'date':str(day),'value':all_rows.get(str(day))}
                for day in (query.start+timedelta(days=i) for i in range((query.end-query.start).days+1))]
        values = [row['value'] for row in rows if row['value'] is not None]
        total=round(sum(values),3) if values else None
        if name=='get_cost_estimate':
            rate=data[query.utility]['rate']
            return {'unit':'EUR','total':round(total*rate,2) if total is not None else None,
                    'rate_eur_per_m3':rate,'days_observed':len(values),'period':[str(query.start),str(query.end)]}
        return {'unit':'m³','total':total,'observed':len(values),
                'average_per_observed_day':round(total/len(values),3) if values else None,
                'peak':max((row for row in rows if row['value'] is not None),key=lambda row:row['value'],default=None),
                'period':[str(query.start),str(query.end)],'recent_days':rows[-62:]}
    if name == 'get_forecast':
        query = Forecast.model_validate(args)
        return {'unit':'m³','days':data[query.utility]['forecast'][:query.days]}
    if name == 'calculate_savings':
        query = Savings.model_validate(args)
        row = data[query.utility]
        factor = query.reduction_percent/100
        return {'hypothesis':True,'m3':None if row['month_total'] is None else round(row['month_total']*factor,3),
                'eur':None if row['cost'] is None else round(row['cost']*factor,2)}
    if name == 'navigate_to_page':
        return {'page':Navigation.model_validate(args).page}
    if name == 'focus_home_view':
        target = SceneAction.model_validate(args).target
        if target not in VIEWS:
            raise ValueError('Vista non disponibile')
        return {'view':target}
    if name == 'get_device_details':
        device=DeviceQuery.model_validate(args).device
        room, label, kind, _, _=APPLIANCES[device]
        recent=db.execute(select(TwinEvent,Reading).join(Reading,TwinEvent.reading_id==Reading.id)
                          .join(Meter,Meter.id==Reading.meter_id)
                          .where(Meter.home_id==home.id,TwinEvent.action==device,
                                 Reading.ts>=int(time.time())-30*86400)
                          .order_by(Reading.ts.desc()).limit(1)).first()
        last_cycle=None
        if recent:
            event, reading=recent
            last_cycle={'ts':reading.ts,'m3':event.units/1000,'duration_minutes':event.minutes}
        return {'device':device,'label':label,'room':room,'utility':kind,'source':'simulatore','last_cycle':last_cycle}
    Input.model_validate(args)
    if name == 'get_monthly_budget':
        keys = ('current','previous','month_total','cost','projected_cost','comparison_30','prior_30','rate','goal')
        return {kind:{key:row[key] for key in keys} for kind,row in data.items()}
    if name == 'get_saving_goals':
        return {kind:{'goal_m3':row['goal'],'observed_m3':row['month_total']} for kind,row in data.items()}
    if name in ('get_anomalies','get_notifications'):
        query=select(Notice,Meter.kind).join(Meter,Meter.id==Notice.meter_id).where(Meter.home_id==home.id)
        if name=='get_anomalies':
            query=query.where(~Notice.kind.in_(('obiettivo80','obiettivo100')))
        return [{'kind':notice.kind,'utility':kind,'ts':notice.ts,'description':notice.reason,'seen':notice.seen}
                for notice,kind in db.execute(query.order_by(Notice.ts.desc()).limit(20))]
    if name == 'get_room_consumption':
        twin=snapshot(db,home)
        return {key:twin[key] for key in ('source','days','rooms','attributed')}
    if name == 'get_home_details':
        return {'people':home.people,'season':home.season,'shower_minutes':home.shower,
                'home_count':db.scalar(select(func.count()).select_from(Home).where(Home.user_id==home.user_id))}
    if name == 'get_meter_status':
        result = {}
        for meter in db.scalars(select(Meter).where(Meter.home_id==home.id)):
            row=latest(db,meter)
            result[meter.kind]={'cumulative_m3':row.value/1000 if row else None,'updated':row.ts if row else None,
                                'recent':bool(row and time.time()-row.ts<=172800)}
        return result
    raise ValueError('Strumento sconosciuto')
