import {
  Stack,
  StackProps,
  Duration,
  CfnOutput,
  aws_iam as iam,
  aws_sqs as sqs,
  aws_stepfunctions as sfn,
  aws_stepfunctions_tasks as tasks,
  aws_pipes as pipes,
} from 'aws-cdk-lib';
import { Construct } from 'constructs';

export class BridgeSfnSqsStack extends Stack {
  constructor(scope: Construct, id: string, props?: StackProps) {
    super(scope, id, props);

    // SQS queue (puedes ajustar visibilidad, DLQ, etc.)
    const queue = new sqs.Queue(this, 'WorkQueue', {
      visibilityTimeout: Duration.minutes(5),
      receiveMessageWaitTime: Duration.seconds(20),
    });

    // Step Function A: envía mensajes a SQS y espera callback (Task Token)
    // Ejemplo: A recibe una lista de items en $.items y los dispara en paralelo.
    const sendToSqsAndWait = new tasks.SqsSendMessage(this, 'SendMessageAndWait', {
      queue,
      messageBody: sfn.TaskInput.fromObject({
        // El patrón waitForTaskToken exige incluir el token en el mensaje
        token: sfn.JsonPath.taskToken,
        payload: sfn.JsonPath.objectAt('$'),
      }),
      integrationPattern: sfn.IntegrationPattern.WAIT_FOR_TASK_TOKEN,
    });

    // Si prefieres mandar N trabajos, envuelve en un Map:
    const map = new sfn.Map(this, 'DispatchWork', {
      inputPath: '$.items',
      itemsPath: '$',
      maxConcurrency: 10,
      resultPath: sfn.JsonPath.DISCARD,
    });
    map.itemProcessor(sendToSqsAndWait);

    const allDone = new sfn.Pass(this, 'AllDone', {
      result: sfn.Result.fromObject({ status: 'ALL_COMPLETED' }),
    });

    const aDefinition = map.next(allDone);

    const stateMachineA = new sfn.StateMachine(this, 'StateMachineA', {
      definition: aDefinition,
    });

    // Permisos: A debe poder enviar a SQS (lo maneja la task, pero damos grant explícito)
    queue.grantSendMessages(stateMachineA.role);

    // Step Function B: procesa y notifica a A con SendTaskSuccess
    // Suponemos que el Pipe pasa el body JSON "tal cual", con { token, payload }
    const doWork = new sfn.Pass(this, 'DoWork', {
      // Simula trabajo
      queryLanguage: sfn.QueryLanguage.JSONATA,
      outputs: {
        processed: true,
        token: '{% $states.input.token %}',
      }
    });

    const notifyA = new tasks.CallAwsService(this, 'SendTaskSuccessToA', {
      service: 'sfn',
      action: 'sendTaskSuccess',
      iamResources: ['*'],
      parameters: {
        // token viene del input del execution de B (inyectado por el Pipe desde el messageBody)
        TaskToken: sfn.JsonPath.stringAt('$.token'),
        Output: sfn.TaskInput.fromObject({
          status: 'OK',
          processedAt: sfn.JsonPath.stringAt('$$.State.EnteredTime'),
        }).value,
      },
    });

    const bDefinition = doWork.next(notifyA);
    const stateMachineB = new sfn.StateMachine(this, 'StateMachineB', {
      definition: bDefinition,
    });

    // B necesita permiso para SendTaskSuccess
    stateMachineA.grant(stateMachineB, 'states:SendTaskSuccess', 'states:SendTaskFailure');

    // EventBridge Pipe: SQS -> Step Function B
    // Role del Pipe con permisos para leer SQS y arrancar ejecuciones en B
    const pipeRole = new iam.Role(this, 'PipeRole', {
      assumedBy: new iam.ServicePrincipal('pipes.amazonaws.com'),
    });

    queue.grantConsumeMessages(pipeRole);
    stateMachineB.grantStartExecution(pipeRole);

    // Crea el Pipe. Hacemos que B reciba el "message body" como input del execution.
    const pipe = new pipes.CfnPipe(this, 'SqsToSfnPipe', {
      roleArn: pipeRole.roleArn,
      source: queue.queueArn,
      sourceParameters: {
        sqsQueueParameters: {
          batchSize: 1,
        },
      },
      target: stateMachineB.stateMachineArn,
      targetParameters: {
        stepFunctionStateMachineParameters: {
          invocationType: 'FIRE_AND_FORGET',
        },
        inputTemplate:
          '{ "payload": <$.body.payload>, "token": <$.body.token> }',
      },
    });

    // Salidas útiles
    new CfnOutput(this, 'StateMachineAArn', {
      value: stateMachineA.stateMachineArn,
    });
    new CfnOutput(this, 'QueueUrl', { value: queue.queueUrl });
    new CfnOutput(this, 'StateMachineBArn', {
      value: stateMachineB.stateMachineArn,
    });
  }
}
