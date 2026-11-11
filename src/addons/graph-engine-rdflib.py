"""Private bounded RDFLib worker. Inline model input; no owner storage mutation."""
import sys,json,time,math,os,resource,signal
sys.dont_write_bytecode=True
resource.setrlimit(resource.RLIMIT_CORE,(0,0))
resource.setrlimit(resource.RLIMIT_AS,(2*1024**3,2*1024**3))
START=time.process_time();io_denied=False
class Held(Exception):
 def __init__(self,code):self.code=code;super().__init__(code)
def fail(code):raise Held(code)
def pairs(items):
 result={}
 for key,value in items:
  if key in result:fail('DUPLICATE_JSON_KEY')
  result[key]=value
 return result
def emit(value):
 raw=json.dumps(value,ensure_ascii=False,allow_nan=False,separators=(',',':')).encode('utf8')
 if len(raw)>LIMITS.get('maxOutputBytes',4*1024**2):raw=json.dumps({'status':'ERROR','engineDigest':ENGINE,'requestDigest':REQUEST,'code':'OUTPUT_LIMIT','detail':'OUTPUT_LIMIT','cpuMs':cpu()}).encode()
 sys.stdout.buffer.write(raw);sys.stdout.buffer.flush()
def cpu():return (time.process_time()-START)*1000
def positive(v,low,high):
 if type(v) is not int or not low<=v<=high:fail('INVALID_LIMITS')
 return v
LIMITS={};ENGINE='';REQUEST=''
try:
 raw=sys.stdin.buffer.read(8*1024**2+1)
 if len(raw)>8*1024**2:fail('INPUT_LIMIT')
 packet=json.loads(raw.decode('utf8'),object_pairs_hook=pairs)
 ENGINE=packet['engineDigest'];REQUEST=packet['call']['requestDigest'];call=packet['call'];req=call['request'];LIMITS=call['limits'];settings=packet['settings']
 cpu_budget=positive(LIMITS['maxCpuMs'],1,30000);memory=positive(LIMITS['memoryMiB'],256,2048)
 max_items=positive(LIMITS['maxItems'],1,20000);positive(LIMITS['maxInputBytes'],1024,4*1024**2);positive(LIMITS['maxOutputBytes'],1024,8*1024**2)
 seconds=max(1,math.ceil(cpu_budget/1000));resource.setrlimit(resource.RLIMIT_CPU,(seconds,seconds+1));resource.setrlimit(resource.RLIMIT_AS,(memory*1024**2,memory*1024**2))
 signal.signal(signal.SIGXCPU,lambda *_:fail('CPU_LIMIT'))
 import importlib.metadata
 import rdflib
 from rdflib import Dataset,Graph,BNode,URIRef,Literal
 from rdflib.namespace import XSD,SH,OWL
 from rdflib.plugins.sparql.parser import parseQuery,parseUpdate
 from rdflib.plugins.sparql.parserutils import CompValue,Expr
 from rdflib.plugins.sparql.algebra import translateQuery,translateUpdate
 from rdflib.plugins.sparql.processor import SPARQLProcessor,SPARQLUpdateProcessor
 from rdflib.query import Processor,UpdateProcessor
 from pyparsing import ParseResults
 from pyshacl import validate
 from owlrl import DeductiveClosure,RDFS_Semantics,OWLRL_Semantics
 expected={'rdflib':'7.6.0','pyshacl':'0.40.1','owlrl':'7.6.2'}
 if {p:importlib.metadata.version(p) for p in expected}!=expected:fail('ENGINE_VERSION_MISMATCH')
 rdflib.NORMALIZE_LITERALS=False
 rdflib.plugins.sparql.SPARQL_LOAD_GRAPHS=False
 rdflib.plugins.sparql.SPARQL_DEFAULT_GRAPH_UNION=False
 import sysconfig
 allowed_roots={os.path.realpath(p) for key,p in sysconfig.get_paths().items() if key in ('stdlib','platstdlib','purelib','platlib')}
 for mod in [rdflib,sys.modules['pyshacl'],sys.modules['owlrl']]:allowed_roots.add(os.path.dirname(os.path.realpath(mod.__file__)))
 def audit(event,args):
  global io_denied
  denied=event.startswith(('socket.','subprocess.','os.exec','os.spawn')) or event in ('os.system','os.fork','urllib.Request','ctypes.dlopen')
  if event=='open':
   path,mode,flags=args
   if isinstance(path,int):denied=path not in (0,1,2)
   else:
    path=os.path.realpath(os.fspath(path));writing=(isinstance(mode,str) and any(c in mode for c in 'wax+')) or (isinstance(flags,int) and bool(flags & (os.O_WRONLY|os.O_RDWR|os.O_CREAT|os.O_TRUNC|os.O_APPEND)))
    denied=writing or not any(path==base or path.startswith(base+os.sep) for base in allowed_roots)
  if denied:io_denied=True;fail('OWNER_IO_FORBIDDEN')
 sys.addaudithook(audit)
 def walk(value):
  if isinstance(value,CompValue):
   yield value
   for child in value.values():yield from walk(child)
  elif isinstance(value,(list,tuple,ParseResults)):
   for child in value:yield from walk(child)
  elif isinstance(value,dict):
   for child in value.values():yield from walk(child)
 def canonical_string(value):
  # RDF 1.1 simple and xsd:string spellings denote one RDF term. RDFLib 7.6
  # stores them separately, so use its simple-literal representation internally.
  if isinstance(value,Literal) and value.datatype==XSD.string and not value.language:
   return Literal(str(value),normalize=False)
  return value
 def rewrite(value,atom,expressions=False):
  if isinstance(value,Literal) or isinstance(value,BNode):return atom(value)
  if isinstance(value,(CompValue,dict)):
   entries=list(value.items());value.clear()
   for k,v in entries:value[atom(k)]=rewrite(v,atom,expressions)
   # RDFLib stores the translated EXISTS pattern as an instance attribute that
   # shadows the dict entry; evaluation reads the attribute.
   if isinstance(value,CompValue):
    for k,v in list(vars(value).items()):
     if k not in ('name','ctx','_evalfn'):setattr(value,k,rewrite(v,atom,expressions))
   if expressions and isinstance(value,Expr) and value._evalfn:
    original=value._evalfn
    value._evalfn=lambda ctx,fn=original:canonical_string(fn(ctx))
   return value
  if isinstance(value,list):return [rewrite(v,atom,expressions) for v in value]
  if isinstance(value,tuple):return tuple(rewrite(v,atom,expressions) for v in value)
  if isinstance(value,set):return {rewrite(v,atom,expressions) for v in value}
  return value
 reserved_blanks=set()
 def fresh_blank():
  node=BNode()
  while node in reserved_blanks:node=BNode()
  reserved_blanks.add(node);return node
 def contains_blank(value):
  if isinstance(value,BNode):return True
  if isinstance(value,dict):return any(contains_blank(k) or contains_blank(v) for k,v in value.items())
  if isinstance(value,(list,tuple,set)):return any(contains_blank(v) for v in value)
  return False
 def prepare_query(parsed,base=None,initNs=None):
  prepared=translateQuery(parsed,base,initNs)
  prepared.algebra=rewrite(prepared.algebra,canonical_string,True)
  return prepared
 def prepare_update(parsed,initNs=None):
  prepared=translateUpdate(parsed,initNs=initNs)
  for operation in prepared.algebra:
   rewrite(operation,canonical_string,True)
   for node in walk(operation):
    if node.name in ('DeleteData','DeleteClause','DeleteWhere') and contains_blank(node):fail('DELETE_BLANK_NODE_FORBIDDEN')
   if operation.name=='InsertData':
    names={}
    def insert_term(value):
     if not isinstance(value,BNode):return value
     if value not in names:names[value]=fresh_blank()
     return names[value]
    rewrite(operation,insert_term)
  return prepared
 # Process-local plugin registration also covers pySHACL's internal Graph.query
 # calls. No installed library or host process is patched.
 class Rdf11QueryProcessor(SPARQLProcessor):
  def query(self,value,initBindings=None,initNs=None,base=None,DEBUG=False):
   if isinstance(value,str):
    parsed=parseQuery(value);nodes=list(walk(parsed))
    if any(n.name=='ServiceGraphPattern' for n in nodes):fail('UNREGISTERED_QUERY_IO')
    if op=='VALIDATE' and any(n.name=='DatasetClause' for n in nodes):fail('SHAPE_DATASET_CLAUSE_UNSUPPORTED')
    value=prepare_query(parsed,base,initNs)
   return super().query(value,initBindings,initNs,base,DEBUG)
 class Rdf11UpdateProcessor(SPARQLUpdateProcessor):
  def update(self,value,initBindings=None,initNs=None):
   if isinstance(value,str):value=prepare_update(parseUpdate(value),initNs)
   return super().update(value,initBindings,initNs)
 rdflib.plugin.register('sparql',Processor,'__main__','Rdf11QueryProcessor')
 rdflib.plugin.register('sparql',UpdateProcessor,'__main__','Rdf11UpdateProcessor')
 query_ops={'ASK':'AskQuery','SELECT':'SelectQuery','CONSTRUCT':'ConstructQuery','DESCRIBE':'DescribeQuery'}
 op=req['operation'];clauses=[];cacheable=False
 def inspect_query(query,update=False):
  try:parsed=parseUpdate(query) if update else parseQuery(query)
  except Exception:fail('QUERY_SYNTAX_ERROR')
  found=list(walk(parsed))
  if any(n.name in ('ServiceGraphPattern','Load') for n in found):fail('UNREGISTERED_QUERY_IO')
  for n in found:
   if n.name in ('DatasetClause','UsingClause'):
    clauses.extend(str(v) if isinstance(v,URIRef) else 'UNRESOLVED_DATASET_CLAUSE' for v in n.values())
  return parsed,found
 if op in query_ops:
  if 'query' not in req or 'shapes' in req or 'graph' in req:fail('OPERATION_ARGUMENT_MISMATCH')
  parsed,found=inspect_query(req['query'])
  if parsed[1].name!=query_ops[op]:fail('OPERATION_KIND_MISMATCH')
  volatile={'Builtin_RAND','Builtin_NOW','Builtin_UUID','Builtin_STRUUID','Builtin_BNODE'}
  cacheable=op in ('ASK','SELECT') and not any(n.name in volatile for n in found)
  prepared=prepare_query(parsed)
 elif op=='UPDATE':
  if 'query' not in req or 'shapes' in req or 'graph' in req:fail('OPERATION_ARGUMENT_MISMATCH')
  parsed,found=inspect_query(req['query'],True)
  prepared=prepare_update(parsed)
 elif op in ('VALIDATE','RDFS','OWL_RL'):
  if 'query' in req or (op=='VALIDATE') != ('shapes' in req):fail('OPERATION_ARGUMENT_MISMATCH')
 else:fail('OPERATION_UNSUPPORTED')
 if op in query_ops or op=='UPDATE':
  clauses=[str(v) for n in walk(prepared.algebra) if n.name in ('DatasetClause','UsingClause') for v in n.values() if isinstance(v,URIRef)]
 # RDF terms are built explicitly: no RDF/JSON-LD parser can dereference source URLs.
 known={};reverse={};new={};scope_digests={};default=fresh_blank()
 class InlineDataset(Dataset):
  # Dataset.graphs()/contexts() inject the library's fixed sentinel even after
  # changing default_graph. Enumerate the actual store to avoid a phantom name.
  def graphs(self,triple=None):
   seen=False
   for context in self.store.contexts(triple):
    graph=context if isinstance(context,Graph) else self.get_context(context)
    seen=seen or graph.identifier==default
    yield graph
   if not seen:yield self.default_graph
  contexts=graphs
 def decode(t):
  kind=t['termType'];value=t['value']
  if kind=='NamedNode':return URIRef(value)
  if kind=='BlankNode':
   key=(t['scope'],value)
   if key not in known:
    native=fresh_blank();known[key]=native;reverse[native]=dict(t)
   return known[key]
  if kind=='Literal':return canonical_string(Literal(value,lang=t['language'] or None,datatype=None if t['language'] else URIRef(t['datatype']),normalize=False))
  if kind=='DefaultGraph':return default
  fail('INVALID_TERM')
 def encode(t):
  if isinstance(t,URIRef):return {'termType':'NamedNode','value':str(t)}
  if isinstance(t,Literal):
   lang=t.language.lower() if t.language else ''
   return {'termType':'Literal','value':str(t),'language':lang,'datatype':str(rdflib.RDF.langString if lang else t.datatype or XSD.string)}
  if isinstance(t,BNode):
   if t in reverse:return reverse[t]
   if t not in new:new[t]='result_'+str(len(new))
   return {'termType':'BlankNode','scope':call['resultScope'],'value':new[t]}
  fail('INVALID_ENGINE_TERM')
 def graph_term(identifier):return {'termType':'DefaultGraph','value':''} if identifier==default else encode(identifier)
 def load_model(model):
  if model.get('schema')!='usl-rdf-dataset/v1' or len(model['quads'])>max_items:fail('DATASET_LIMIT')
  for s in model['blankNodeScopes']:
   if s['scope'] in scope_digests and scope_digests[s['scope']]!=s['sourceDigest']:fail('BLANK_SCOPE_COLLISION')
   scope_digests[s['scope']]=s['sourceDigest']
  d=InlineDataset(default_union=False);d.default_graph=Graph(store=d.store,identifier=default)
  for g in model['graphs']:
   ident=decode(g)
   if ident!=default:d.graph(ident)
  for q in model['quads']:
   ident=decode(q['graph']);graph=d.default_graph if ident==default else d.graph(ident)
   graph.add((decode(q['subject']),decode(q['predicate']),decode(q['object'])))
  return d
 def model_for(value):
  if isinstance(value,Dataset):
   triples=[(s,p,o,g) for s,p,o,g in value.quads((None,None,None,None))]
   graph_ids={g.identifier for g in value.graphs()};graph_ids.add(default)
  else:triples=[(s,p,o,default) for s,p,o in value];graph_ids={default}
  if len(triples)>max_items:fail('ITEM_LIMIT')
  quads=[{'subject':encode(s),'predicate':encode(p),'object':encode(o),'graph':graph_term(g)} for s,p,o,g in sorted(triples,key=lambda q:tuple(str(t) for t in q))]
  graphs=[{'termType':'DefaultGraph','value':''}]+[graph_term(g) for g in sorted(graph_ids-{default},key=str)]
  used={t['scope'] for q in quads for t in [q['subject'],q['object'],q['graph']] if t['termType']=='BlankNode'}|{t['scope'] for t in graphs if t['termType']=='BlankNode'}
  return {'schema':'usl-rdf-dataset/v1','quads':quads,'graphs':graphs,'blankNodeScopes':[{'scope':s,'sourceDigest':call['requestDigest'] if s==call['resultScope'] else scope_digests[s]} for s in sorted(used)]}
 if op=='VALIDATE':
  shapes=load_model(req['shapes'])
  if any(g['termType']!='DefaultGraph' for g in req['shapes']['graphs']):fail('NAMED_SHAPES_UNSUPPORTED')
  if any(True for _ in shapes.triples((None,OWL.imports,None))):fail('SHAPE_IMPORTS_UNSUPPORTED')
  if any(str(p).startswith(str(SH)+'js') for _,p,_ in shapes.default_graph):fail('SHACL_JS_UNSUPPORTED')
  for predicate in [SH.select,SH.ask,SH.construct]:
   for q in shapes.objects(None,predicate):inspect_query(str(q))
  if clauses:fail('SHAPE_DATASET_CLAUSE_UNSUPPORTED')
 if packet['phase']=='inspect':
  if cpu()>cpu_budget:fail('CPU_LIMIT')
  emit({'status':'OK','engineDigest':ENGINE,'requestDigest':REQUEST,'operation':op,'io':'INLINE_ONLY','cacheable':cacheable,'cpuMs':cpu()})
 elif packet['phase']=='evaluate':
  data=load_model(packet['data'])
  available={str(g.identifier) for g in data.graphs() if isinstance(g.identifier,URIRef)}
  if any(uri not in available for uri in clauses):fail('DATASET_CLAUSE_NOT_IN_SNAPSHOT')
  if op in query_ops:
   result=data.query(prepared)
   if op=='ASK':value={'kind':'BOOLEAN','value':bool(result)}
   elif op=='SELECT':
    variables=[str(v) for v in result.vars];rows=[]
    for row in result:
     if len(rows)>=max_items:fail('ITEM_LIMIT')
     rows.append({name:encode(v) for name,v in zip(variables,row) if v is not None})
    value={'kind':'BINDINGS','variables':variables,'rows':rows}
   else:value={'kind':'GRAPH','dataset':model_for(result.graph)}
  elif op=='UPDATE':data.update(prepared);value={'kind':'UPDATE','dataset':model_for(data)}
  else:
   selection=req.get('graph',{'termType':'DefaultGraph','value':''});ident=decode(selection)
   if selection not in packet['data']['graphs']:fail('SELECTED_GRAPH_MISSING')
   graph=data.default_graph if ident==default else data.graph(ident)
   if op=='VALIDATE':
    conforms,report,_=validate(graph,shacl_graph=shapes.default_graph,inference='none',advanced=False,js=False,do_owl_imports=False,allow_warnings=settings['allowWarnings'],allow_infos=settings['allowInfos'])
    entries=[]
    for item in report.subjects(rdflib.RDF.type,SH.ValidationResult):
     entry={'severity':str(report.value(item,SH.resultSeverity)), 'messages':[encode(m) for m in report.objects(item,SH.resultMessage)]}
     for key,predicate in [('focusNode',SH.focusNode),('path',SH.resultPath),('value',SH.value),('sourceShape',SH.sourceShape)]:
      t=report.value(item,predicate)
      if t is not None:entry[key]=encode(t)
     entries.append(entry)
    value={'kind':'VALIDATION','conforms':bool(conforms),'report':model_for(report),'results':entries}
   else:
    semantics=RDFS_Semantics if op=='RDFS' else OWLRL_Semantics
    DeductiveClosure(semantics,axiomatic_triples=False,datatype_axioms=False).expand(graph)
    value={'kind':'GRAPH','dataset':model_for(data)}
  if io_denied:fail('OWNER_IO_FORBIDDEN')
  if cpu()>cpu_budget:fail('CPU_LIMIT')
  emit({'status':'OK','engineDigest':ENGINE,'requestDigest':REQUEST,'operation':op,'value':value,'cpuMs':cpu()})
 else:fail('INVALID_PHASE')
except BaseException as error:
 code=error.code if isinstance(error,Held) else 'MEMORY_LIMIT' if isinstance(error,MemoryError) else 'ENGINE_ERROR'
 emit({'status':'ERROR','engineDigest':ENGINE,'requestDigest':REQUEST,'code':code,'detail':code,'cpuMs':cpu()})
