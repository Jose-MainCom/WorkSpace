// Skills catalog used to read resumes and job posts.
// One line per skill:  name | Display name | category | aliases (any case) | strict aliases (exact case)
// "Strict" aliases are ordinary words in English ("Go", "Express", "Swift"), so they only count
// when written exactly like that. Add a line to teach the service a new skill.

const RAW = `
javascript|JavaScript|language|javascript,ecmascript,es6|JS
typescript|TypeScript|language|typescript|TS
python|Python|language|python|
java|Java|language|java,java 8,java 11,java 17,java 21|
kotlin|Kotlin|language|kotlin|
scala|Scala|language|scala|
go|Go|language|golang|Go
rust|Rust|language|rustlang|Rust
c++|C++|language|c++,cpp|
c#|C#|language|c#,csharp|
c|C|language||C
php|PHP|language|php|
ruby|Ruby|language|ruby|
swift|Swift|language|swiftui|Swift
objective-c|Objective-C|language|objective-c,objc|
dart|Dart|language||Dart
elixir|Elixir|language|elixir|
erlang|Erlang|language|erlang|
haskell|Haskell|language|haskell|
clojure|Clojure|language|clojure|
r|R|language|rstudio|R
matlab|MATLAB|language|matlab|
perl|Perl|language|perl|
lua|Lua|language|lua|
solidity|Solidity|language|solidity|
sql|SQL|language|sql,t-sql,pl/sql,tsql|
bash|Bash|language|bash,shell scripting,shell script,zsh|
powershell|PowerShell|language|powershell|
html|HTML|frontend|html,html5|
css|CSS|frontend|css,css3|
sass|Sass|frontend|sass,scss|
tailwind|Tailwind CSS|frontend|tailwind,tailwindcss,tailwind css|
bootstrap|Bootstrap|frontend|bootstrap|
react|React|frontend|react,react.js,reactjs|
react native|React Native|mobile|react native,react-native|
next|Next.js|frontend|next.js,nextjs|
vue|Vue|frontend|vue,vue.js,vuejs,vue 3|
nuxt|Nuxt|frontend|nuxt,nuxt.js,nuxtjs|
angular|Angular|frontend|angular,angularjs,angular.js|
svelte|Svelte|frontend|svelte,sveltekit|
solid|SolidJS|frontend|solidjs,solid.js|
jquery|jQuery|frontend|jquery|
redux|Redux|frontend|redux,redux toolkit|
mobx|MobX|frontend|mobx|
webpack|Webpack|frontend|webpack|
vite|Vite|frontend|vite,vitejs|
storybook|Storybook|frontend|storybook|
three.js|Three.js|frontend|three.js,threejs|
d3|D3.js|frontend|d3.js,d3js|
webgl|WebGL|frontend|webgl|
node|Node.js|backend|node.js,nodejs,node js|Node
express|Express|backend|express.js,expressjs|Express
nestjs|NestJS|backend|nestjs,nest.js|
fastify|Fastify|backend|fastify|
deno|Deno|backend|deno|
bun|Bun|backend||Bun
django|Django|backend|django,django rest framework,drf|
flask|Flask|backend||Flask
fastapi|FastAPI|backend|fastapi|
spring|Spring|backend|spring boot,springboot,spring framework,spring mvc|Spring
hibernate|Hibernate|backend|hibernate|
.net|.NET|backend|.net,dotnet,asp.net,.net core,asp.net core|
rails|Ruby on Rails|backend|ruby on rails,ror|Rails
laravel|Laravel|backend|laravel|
symfony|Symfony|backend|symfony|
graphql|GraphQL|backend|graphql,apollo graphql|
grpc|gRPC|backend|grpc|
rest|REST APIs|backend|rest api,rest apis,restful,restful api|REST
microservices|Microservices|backend|microservices,microservice|
websockets|WebSockets|backend|websocket,websockets,socket.io|
postgresql|PostgreSQL|database|postgresql,postgres,psql|
mysql|MySQL|database|mysql,mariadb|
sqlite|SQLite|database|sqlite|
sql server|SQL Server|database|sql server,mssql,ms sql|
oracle|Oracle DB|database|oracle database,oracle db,pl/sql|
mongodb|MongoDB|database|mongodb,mongo,mongoose|
redis|Redis|database|redis|
elasticsearch|Elasticsearch|database|elasticsearch,elastic search,opensearch|
cassandra|Cassandra|database|cassandra|
dynamodb|DynamoDB|database|dynamodb,dynamo db|
firebase|Firebase|database|firebase,firestore|
supabase|Supabase|database|supabase|
snowflake|Snowflake|data|snowflake|
bigquery|BigQuery|data|bigquery,big query|
redshift|Redshift|data|redshift|
clickhouse|ClickHouse|data|clickhouse|
neo4j|Neo4j|database|neo4j|
prisma|Prisma|backend|prisma|
sequelize|Sequelize|backend|sequelize|
typeorm|TypeORM|backend|typeorm|
kafka|Kafka|data|kafka,apache kafka|
rabbitmq|RabbitMQ|backend|rabbitmq,rabbit mq|
spark|Spark|data|apache spark,pyspark,spark sql|Spark
hadoop|Hadoop|data|hadoop,hdfs|
airflow|Airflow|data|airflow,apache airflow|
dbt|dbt|data|dbt|
pandas|pandas|data|pandas|
numpy|NumPy|data|numpy|
tableau|Tableau|data|tableau|
power bi|Power BI|data|power bi,powerbi|
looker|Looker|data|looker|
etl|ETL|data|etl,elt|
machine learning|Machine Learning|ai|machine learning,ml engineering|ML
deep learning|Deep Learning|ai|deep learning|
tensorflow|TensorFlow|ai|tensorflow|
pytorch|PyTorch|ai|pytorch,torch|
scikit-learn|scikit-learn|ai|scikit-learn,sklearn,scikit learn|
keras|Keras|ai|keras|
nlp|NLP|ai|nlp,natural language processing|
computer vision|Computer Vision|ai|computer vision,opencv|
llm|LLMs|ai|llm,llms,large language models,generative ai,genai|
langchain|LangChain|ai|langchain|
openai api|OpenAI API|ai|openai api,gpt-4,chatgpt api|
hugging face|Hugging Face|ai|hugging face,huggingface,transformers library|
aws|AWS|cloud|aws,amazon web services,ec2,s3,lambda,ecs,eks,cloudformation|
gcp|Google Cloud|cloud|gcp,google cloud,google cloud platform,gke|
azure|Azure|cloud|azure,microsoft azure|
docker|Docker|devops|docker,dockerfile,docker compose|
kubernetes|Kubernetes|devops|kubernetes,k8s,helm|
terraform|Terraform|devops|terraform|
ansible|Ansible|devops|ansible|
pulumi|Pulumi|devops|pulumi|
jenkins|Jenkins|devops|jenkins|
github actions|GitHub Actions|devops|github actions|
gitlab ci|GitLab CI|devops|gitlab ci,gitlab-ci|
circleci|CircleCI|devops|circleci|
ci/cd|CI/CD|devops|ci/cd,cicd,continuous integration,continuous delivery|
linux|Linux|devops|linux,ubuntu,debian,centos,rhel|
nginx|Nginx|devops|nginx|
prometheus|Prometheus|devops|prometheus|
grafana|Grafana|devops|grafana|
datadog|Datadog|devops|datadog|
serverless|Serverless|cloud|serverless|
vercel|Vercel|cloud|vercel|
git|Git|tools|git,github,gitlab,bitbucket|
jira|Jira|tools|jira|
figma|Figma|tools|figma|
jest|Jest|testing|jest|
mocha|Mocha|testing||Mocha
cypress|Cypress|testing|cypress|
playwright|Playwright|testing|playwright|
selenium|Selenium|testing|selenium,webdriver|
pytest|pytest|testing|pytest|
junit|JUnit|testing|junit|
testing library|Testing Library|testing|react testing library,testing library|
tdd|TDD|testing|tdd,test-driven development,test driven development|
android|Android|mobile|android,android sdk|
ios|iOS|mobile|ios,ios sdk|
flutter|Flutter|mobile|flutter|
xamarin|Xamarin|mobile|xamarin|
unity|Unity|games|unity3d,unity engine|Unity
unreal|Unreal Engine|games|unreal engine,unreal,ue5,ue4|
blockchain|Blockchain|web3|blockchain,web3,smart contracts,ethereum|
salesforce|Salesforce|platforms|salesforce,apex,lightning web components|
sap|SAP|platforms|sap abap,abap|SAP
shopify|Shopify|platforms|shopify,liquid templates|
wordpress|WordPress|platforms|wordpress,woocommerce|
servicenow|ServiceNow|platforms|servicenow|
oauth|OAuth|security|oauth,oauth2,openid connect,oidc|
security|Application Security|security|appsec,application security,owasp|
agile|Agile|process|agile,scrum,kanban|
system design|System Design|process|system design,distributed systems|
`;

export const SKILLS = RAW.trim().split('\n').map((line) => {
  const [name, display, category, aliases = '', strict = ''] = line.split('|').map((s) => s.trim());
  return {
    name,
    display,
    category,
    aliases: aliases.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean),
    strict: strict.split(',').map((s) => s.trim()).filter(Boolean),
  };
});

/** Any alias or name (lower case) -> skill. */
export const SKILL_INDEX = new Map();
for (const s of SKILLS) {
  for (const k of [s.name, s.display.toLowerCase(), ...s.aliases, ...s.strict.map((x) => x.toLowerCase())]) {
    if (!SKILL_INDEX.has(k)) SKILL_INDEX.set(k, s);
  }
}
