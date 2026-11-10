"""Bounded, in-memory CP18 backend observations; no owner adapter or endpoint grant."""
import hashlib,json,sys,time
from pathlib import Path
from datetime import datetime,timezone
from importlib.metadata import version
import rdflib
from rdflib import Dataset,Graph,BNode,URIRef,Literal,Namespace,RDF
from rdflib.namespace import XSD,SH,RDFS,OWL
from rdflib.plugins.sparql.parser import parseQuery,parseUpdate
from rdflib.plugins.sparql.parserutils import CompValue
from pyparsing import ParseResults
from pyshacl import validate
from owlrl import DeductiveClosure,RDFS_Semantics,OWLRL_Semantics

start=time.monotonic();checks=[]
def check(name,observed,expected):
 assert observed==expected,(name,observed,expected)
 checks.append({'name':name,'observed':observed,'expected':expected,'status':'PASS'})
def nodes(value):
 if isinstance(value,CompValue):
  yield value.name
  for child in value.values():yield from nodes(child)
 elif isinstance(value,(list,tuple,ParseResults)):
  for child in value:yield from nodes(child)
 elif isinstance(value,dict):
  for child in value.values():yield from nodes(child)
check('default literal normalization changes lexical form',str(Literal('01',datatype=XSD.integer)),'1')
rdflib.NORMALIZE_LITERALS=False
check('explicit lexical policy preserves literal',str(Literal('01',datatype=XSD.integer)),'01')
d=Dataset(default_union=False);d.default_graph=Graph(store=d.store,identifier=BNode('probe_default'))
d.default_graph.add((URIRef('urn:s'),URIRef('urn:p'),Literal('01',datatype=XSD.integer,normalize=False)))
d.graph(URIRef('urn:x-rdflib:default')).add((URIRef('urn:s'),URIRef('urn:p'),Literal('named',normalize=False)))
check('SELECT preserves typed literal lexical form',[str(row[0]) for row in d.query('SELECT ?v WHERE { <urn:s> <urn:p> ?v }')],['01'])
check('sameTerm query literals follow lexical policy',bool(d.query('ASK { <urn:s> <urn:p> ?v FILTER(sameTerm(?v,"01"^^<http://www.w3.org/2001/XMLSchema#integer>)) }')),True)
check('named graph matching default sentinel remains distinct',[str(row[0]) for row in d.query('SELECT ?v WHERE { GRAPH <urn:x-rdflib:default> { <urn:s> <urn:p> ?v } }')],['named'])
constructed=d.query('CONSTRUCT { <urn:s> <urn:copy> ?v } WHERE { <urn:s> <urn:p> ?v }').graph
check('CONSTRUCT preserves lexical values',[str(o) for o in constructed.objects(URIRef('urn:s'),URIRef('urn:copy'))],['01'])
check('SERVICE literal is not a service operation','ServiceGraphPattern' in set(nodes(parseQuery('ASK { FILTER("SERVICE"="SERVICE") }'))),False)
check('actual SERVICE is visible to the parser without executing it','ServiceGraphPattern' in set(nodes(parseQuery('ASK { SERVICE <https://example.invalid/sparql> { ?s ?p ?o } }'))),True)
check('LOAD is distinguishable without performing its effect','Load' in set(nodes(parseUpdate('LOAD <https://example.invalid/data>'))),True)
g=Graph();g.add((URIRef('urn:s'),RDF.type,URIRef('urn:Thing')))
shapes=Graph();shape=URIRef('urn:shape');prop=BNode('property')
for triple in [(shape,RDF.type,SH.NodeShape),(shape,SH.targetNode,URIRef('urn:s')),(shape,SH.property,prop),(prop,SH.path,URIRef('urn:required')),(prop,SH.minCount,Literal(1)),(prop,SH.severity,SH.Warning)]:shapes.add(triple)
conforms,report,_=validate(g,shacl_graph=shapes,inference='none',advanced=False,js=False,do_owl_imports=False)
check('SHACL warning severity is retained',sorted(str(o) for o in report.objects(None,SH.resultSeverity)),[str(SH.Warning)])
check('SHACL default warning policy affects conforms',bool(conforms),False)
allowed,allowed_report,_=validate(g,shacl_graph=shapes,inference='none',advanced=False,js=False,do_owl_imports=False,allow_warnings=True)
check('SHACL allow_warnings changes conforms but keeps report', [bool(allowed),sorted(str(o) for o in allowed_report.objects(None,SH.resultSeverity))],[True,[str(SH.Warning)]])
rdfs=Graph();rdfs.add((URIRef('urn:A'),RDFS.subClassOf,URIRef('urn:B')));rdfs.add((URIRef('urn:x'),RDF.type,URIRef('urn:A')))
DeductiveClosure(RDFS_Semantics,axiomatic_triples=False,datatype_axioms=False).expand(rdfs)
check('selected RDFS regime derives subclass type',(URIRef('urn:x'),RDF.type,URIRef('urn:B')) in rdfs,True)
rl=Graph();p=URIRef('urn:p');rl.add((p,RDF.type,OWL.TransitiveProperty));rl.add((URIRef('urn:a'),p,URIRef('urn:b')));rl.add((URIRef('urn:b'),p,URIRef('urn:c')))
DeductiveClosure(OWLRL_Semantics,axiomatic_triples=False,datatype_axioms=False).expand(rl)
check('selected OWL-RL regime derives transitivity',(URIRef('urn:a'),p,URIRef('urn:c')) in rl,True)
update=Graph();update.update('INSERT DATA { <urn:s> <urn:effect> "fixture-only" }')
check('in-memory direct update effect',[(str(s),str(p),str(o)) for s,p,o in update],[('urn:s','urn:effect','fixture-only')])
root=Path(__file__).resolve().parents[2]
paths=['research/graph-engine-adapter/probe.py','scripts/requirements-standards.txt']
print(json.dumps({'schema':'usl-graph-engine-probe/v1','claim':'DIRECT_BACKEND_OBSERVATIONS_ONLY','ownerAdapter':'NOT_IMPLEMENTED','liveEndpointAccess':'NOT_ATTEMPTED','recordedAt':datetime.now(timezone.utc).isoformat(),'versions':{p:version(p) for p in ['rdflib','pyshacl','owlrl']},'settings':{'normalizeLiterals':False,'defaultUnion':False,'defaultGraph':'separate private blank node','shaclJs':False,'shaclImports':False},'sourcePins':{p:'sha256:'+hashlib.sha256((root/p).read_bytes()).hexdigest() for p in paths},'checks':checks,'seconds':time.monotonic()-start},ensure_ascii=False,indent=2))
