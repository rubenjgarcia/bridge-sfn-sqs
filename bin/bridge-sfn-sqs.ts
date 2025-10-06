#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib';
import { BridgeSfnSqsStack } from '../lib/bridge-sfn-sqs-stack';

const app = new cdk.App();
new BridgeSfnSqsStack(app, 'StepFunctionsSqsStack', {});
